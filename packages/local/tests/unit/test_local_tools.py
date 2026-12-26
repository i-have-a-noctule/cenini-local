import io
import json
import os
from pathlib import Path

import httpx
import pytest
from cenini_engine.domain import (
    EffectiveRequest,
    ModelCapabilities,
    ProviderImage,
    ProviderOutput,
)
from cenini_engine.domain.catalog import load_catalog
from cenini_engine.mcp.reply import ToolReply
from cenini_engine.mcp.server import CeniniServer
from cenini_engine.mcp.ui import ResourceCsp
from cenini_engine.pipeline.runner import ProviderRunner
from mcp import Client
from PIL import Image
from pydantic import BaseModel

from cenini_local.files import ImageFiles
from cenini_local.generate import LocalGenerator
from cenini_local.jobs import LocalJobs
from cenini_local.schemas import (
    CheckGenerationArguments,
    CheckStatusArguments,
    GenerateImageArguments,
    GenerationFeedArguments,
)
from cenini_local.tools import TOOL_PREFIX, LocalTools, local_tool_catalog

HOSTED_ONLY_WORDS = ("memor", "box", "style", "credit")
ARGUMENT_MODELS: dict[str, type[BaseModel]] = {
    "generate_image": GenerateImageArguments,
    "check_generation": CheckGenerationArguments,
    "check_status": CheckStatusArguments,
    "generation_feed": GenerationFeedArguments,
}


def png_bytes() -> bytes:
    buffer = io.BytesIO()
    Image.new("RGB", (64, 64), "teal").save(buffer, format="PNG")
    return buffer.getvalue()


class FakeFal:
    name = "fal"

    async def generate(
        self, request: EffectiveRequest, capabilities: ModelCapabilities
    ) -> ProviderOutput:
        return ProviderOutput(images=(ProviderImage(data=png_bytes()),), model=request.model)


def local_tools(client: httpx.AsyncClient, output_dir: Path) -> LocalTools:
    catalog = load_catalog()
    generator = LocalGenerator(
        providers={"fal": FakeFal()},
        catalog=catalog,
        runner=ProviderRunner(
            max_concurrency=2, retry_max_attempts=1, breaker_threshold=5, breaker_reset_seconds=60
        ),
        client=client,
        files=ImageFiles(output_dir),
        default_provider=None,
    )
    return LocalTools(
        generator=generator,
        jobs=LocalJobs(generator.generate_one),
        catalog=catalog,
        provider_names=("fal",),
        default_provider=None,
        output_dir=output_dir,
        client=client,
    )


def reply_json(reply: ToolReply) -> dict[str, object]:
    first_block = reply.blocks[0]
    assert isinstance(first_block, str)
    parsed: dict[str, object] = json.loads(first_block)
    return parsed


def test_the_instructions_name_no_hosted_feature() -> None:
    instructions = local_tool_catalog(("fal",), None).instructions.lower()

    assert not [word for word in HOSTED_ONLY_WORDS if word in instructions]


def test_the_provider_field_names_only_the_providers_with_a_key() -> None:
    generate_image = next(
        tool
        for tool in local_tool_catalog(("fal", "openai"), None).tools
        if tool.name == "generate_image"
    )
    provider_field = next(
        field for field in generate_image.input_schema.properties if field.name == "provider"
    )

    assert provider_field.description == (
        "One of the providers with a key: fal, openai. Default: fal."
    )


@pytest.mark.parametrize("tool_name", ARGUMENT_MODELS)
def test_each_schema_field_is_an_argument_the_handler_reads(tool_name: str) -> None:
    tool = next(tool for tool in local_tool_catalog((), None).tools if tool.name == tool_name)
    schema_fields = {field.name for field in tool.input_schema.properties}

    assert schema_fields <= set(ARGUMENT_MODELS[tool_name].model_fields)


async def test_a_generation_opens_the_card_without_hosted_actions_and_saves_a_file(
    tmp_path: Path,
) -> None:
    async with httpx.AsyncClient() as client:
        tools = local_tools(client, tmp_path)
        started = await tools.call(f"{TOOL_PREFIX}generate_image", {"scene": "a teal kite"})
        batch_id = reply_json(started)["batch_id"]
        checked = await tools.call("check_generation", {"batch_id": batch_id})

    assert started.structured is not None
    assert started.structured["view"] == "generations"
    assert started.structured["capabilities"] == {"boxes": False, "styles": False, "save": False}
    finished_job = reply_json(checked)["jobs"][0]  # type: ignore[index]
    saved_path = Path(finished_job["images"][0]["path"])
    assert saved_path.parent == tmp_path
    assert saved_path.read_bytes().startswith(b"\x89PNG")


async def test_a_second_call_letters_its_images_after_the_first_call(tmp_path: Path) -> None:
    async with httpx.AsyncClient() as client:
        tools = local_tools(client, tmp_path)
        await tools.call(
            "generate_image", {"images": [{"scene": "a teal kite"}, {"scene": "a red kite"}]}
        )
        second = await tools.call("generate_image", {"scene": "a blue kite"})
        checked = await tools.call("check_generation", {"batch_id": reply_json(second)["batch_id"]})

    assert second.structured is not None
    assert (second.structured["first_sequence"], reply_json(second)["images"]) == (2, ["C"])
    assert reply_json(checked)["jobs"][0]["image"] == "C"  # type: ignore[index]


async def test_a_provider_without_a_key_fails_before_any_job_starts(tmp_path: Path) -> None:
    async with httpx.AsyncClient() as client:
        tools = local_tools(client, tmp_path)
        refused = await tools.call("generate_image", {"scene": "x", "provider": "openai"})

    assert refused.is_error
    assert tools.jobs.feed(tools.jobs.session, since_ms=None) == []


async def test_the_server_lists_three_agent_tools_and_the_card_feed(tmp_path: Path) -> None:
    async with httpx.AsyncClient() as client:
        server = CeniniServer(
            local_tools(client, tmp_path),
            catalog=local_tool_catalog(("fal",), None),
            tool_prefix=TOOL_PREFIX,
            ui_html="<!doctype html>",
            csp=ResourceCsp(resource_domains=()),
        ).server()
        async with Client(server) as mcp_client:
            listed = await mcp_client.list_tools()

    names = {tool.name for tool in listed.tools}
    assert names == {
        f"{TOOL_PREFIX}generate_image",
        f"{TOOL_PREFIX}check_generation",
        f"{TOOL_PREFIX}check_status",
        f"{TOOL_PREFIX}generation_feed",
    }


async def test_an_input_image_path_that_is_not_a_regular_file_is_refused(tmp_path: Path) -> None:
    fifo = tmp_path / "pipe"
    os.mkfifo(fifo)
    async with httpx.AsyncClient() as client:
        tools = local_tools(client, tmp_path)
        refused = await tools.call("generate_image", {"scene": "x", "input_images": [str(fifo)]})

    assert refused.is_error
    assert "is not an image file" in str(refused.blocks[0])
