import asyncio
import base64
import io
from pathlib import Path

import httpx
import pytest
from cenini_engine.domain import (
    EffectiveRequest,
    GenerationRequest,
    ModelCapabilities,
    ProviderError,
    ProviderImage,
    ProviderOutput,
)
from cenini_engine.domain.catalog import load_catalog
from cenini_engine.pipeline.runner import ProviderRunner
from PIL import Image

from cenini_local.errors import OutputFolderError, ProviderNotReadyError
from cenini_local.files import THUMBNAIL_MAX_SIDE, ImageFiles, scene_slug
from cenini_local.generate import LocalGenerator
from cenini_local.jobs import FEED_LIMIT, LocalJobs
from cenini_local.schemas import LocalResult

WAIT_SECONDS = 5.0
IMAGE_SIDE = 1024


def png_bytes(side: int = IMAGE_SIDE) -> bytes:
    buffer = io.BytesIO()
    Image.new("RGB", (side, side), "orange").save(buffer, format="PNG")
    return buffer.getvalue()


class FakeFal:
    name = "fal"

    async def generate(
        self, request: EffectiveRequest, capabilities: ModelCapabilities
    ) -> ProviderOutput:
        return ProviderOutput(images=(ProviderImage(data=png_bytes()),), model=request.model)


def runner() -> ProviderRunner:
    return ProviderRunner(
        max_concurrency=2, retry_max_attempts=1, breaker_threshold=5, breaker_reset_seconds=60
    )


def generator(client: httpx.AsyncClient, output_dir: Path) -> LocalGenerator:
    return LocalGenerator(
        providers={"fal": FakeFal()},
        catalog=load_catalog(),
        runner=runner(),
        client=client,
        files=ImageFiles(output_dir),
        default_provider=None,
    )


async def test_a_generation_saves_a_png_and_a_small_thumbnail(tmp_path: Path) -> None:
    output_dir = tmp_path / "cenini-images"
    async with httpx.AsyncClient() as client:
        result = await generator(client, output_dir).generate_one(
            GenerationRequest(scene="A red fox, at dusk!")
        )

    saved = result.images[0]
    assert saved.path.parent == output_dir
    assert saved.path.name.startswith("a-red-fox-at-dusk-")
    assert saved.path.read_bytes().startswith(b"\x89PNG")
    assert saved.thumb_data_uri is not None
    thumbnail = base64.b64decode(saved.thumb_data_uri.split(",", 1)[1])
    assert max(Image.open(io.BytesIO(thumbnail)).size) <= THUMBNAIL_MAX_SIDE


async def test_a_provider_without_a_key_is_refused_with_the_ready_ones(tmp_path: Path) -> None:
    async with httpx.AsyncClient() as client:
        with pytest.raises(ProviderNotReadyError, match="Ready providers: fal"):
            await generator(client, tmp_path).generate_one(
                GenerationRequest(scene="a fox", provider="openai")
            )


def test_a_scene_of_symbols_still_names_the_file() -> None:
    assert scene_slug("!!!") == "image"


async def finished_after(delay_seconds: float, request: GenerationRequest) -> LocalResult:
    await asyncio.sleep(delay_seconds)
    if request.scene == "broken":
        raise ProviderError("fal", "the model refused the prompt")
    return LocalResult(
        generation_id="gen",
        provider="fal",
        model="m",
        images=(),
        downgrades=(),
        duration_seconds=delay_seconds,
        cost=None,
    )


async def test_waiting_on_a_batch_returns_once_every_job_has_finished() -> None:
    jobs = LocalJobs(lambda request: finished_after(0.01, request))
    batch = jobs.start_batch([GenerationRequest(scene="ok"), GenerationRequest(scene="broken")])

    finished = await jobs.wait_for_batch(batch.batch_id, WAIT_SECONDS)

    assert [job.state for job in finished] == ["completed", "failed"]
    assert finished[1].error == "[fal] the model refused the prompt"
    assert len(jobs.feed(jobs.session, since_ms=None)) == 2


class CountingFal(FakeFal):
    calls = 0

    async def generate(
        self, request: EffectiveRequest, capabilities: ModelCapabilities
    ) -> ProviderOutput:
        CountingFal.calls += 1
        return await super().generate(request, capabilities)


async def test_an_unwritable_output_folder_fails_before_the_provider_is_paid(
    tmp_path: Path,
) -> None:
    blocking_file = tmp_path / "taken"
    blocking_file.write_text("not a folder")
    async with httpx.AsyncClient() as client:
        unwritable = LocalGenerator(
            providers={"fal": CountingFal()},
            catalog=load_catalog(),
            runner=runner(),
            client=client,
            files=ImageFiles(blocking_file / "cenini-images"),
            default_provider=None,
        )
        with pytest.raises(OutputFolderError, match="CENINI_OUTPUT_DIR"):
            await unwritable.generate_one(GenerationRequest(scene="a fox"))

    assert CountingFal.calls == 0


async def test_the_card_feed_holds_only_the_newest_jobs() -> None:
    jobs = LocalJobs(lambda request: finished_after(0, request))
    batch = jobs.start_batch(
        [GenerationRequest(scene=f"s{index}") for index in range(FEED_LIMIT + 3)]
    )
    await jobs.wait_for_batch(batch.batch_id, WAIT_SECONDS)

    feed = jobs.feed(jobs.session, since_ms=None)

    assert feed[0].request.scene == "s3"
    assert len(feed) == FEED_LIMIT
