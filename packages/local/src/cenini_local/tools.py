import asyncio
import base64
import binascii
import json
import stat
from collections.abc import Awaitable, Callable, Mapping
from functools import cache
from importlib.resources import files
from pathlib import Path
from typing import Final

import httpx
from cenini_engine.domain import (
    GenerationRequest,
    ImageMcpError,
    InputImage,
    ModelCatalog,
    ValidationError,
)
from cenini_engine.domain.feed import image_letter
from cenini_engine.domain.ids import now_ms
from cenini_engine.mcp.elicitation import (
    NO_CLIENT_FEATURES,
    ClientFeatures,
    ConfirmationAnswer,
)
from cenini_engine.mcp.reply import ToolReply, json_text
from cenini_engine.mcp.schemas import ToolCatalog
from cenini_engine.mcp.views import (
    CardCapabilities,
    GenerationEntryView,
    GenerationImageView,
    GenerationsAppView,
    GenerationStartedAppView,
)
from cenini_engine.pipeline.image_downloader import download_image
from cenini_engine.pipeline.image_intake import INPUT_IMAGE_LIMITS, inspect_image_async
from pydantic import ValidationError as ArgumentsError

from .generate import DEFAULT_MODEL_BY_PROVIDER, DOWNLOAD_TIMEOUT_SECONDS, LocalGenerator
from .jobs import LocalJobs
from .schemas import (
    CheckGenerationArguments,
    CheckStatusArguments,
    GenerateImageArguments,
    GenerationFeedArguments,
    ImageFields,
    LocalImage,
    LocalJob,
)

TOOL_PREFIX = "cenini___"
TOOL_SCHEMAS_FILE = "tool_schemas.json"
GENERATIONS_VIEW: Final = "generations"
LOCAL_CAPABILITIES = CardCapabilities(boxes=False, styles=False, save=False)
TOP_MODEL_COUNT = 5
MILLISECONDS_PER_SECOND = 1000
URL_PREFIXES = ("http://", "https://")
INPUT_IMAGE_SOURCE = "input image"
DATA_URL_PREFIX = "data:"
NO_PROVIDER_LISTED = "none yet"
SCENE_OR_IMAGES = "Pass scene for one image, or images for several; not both and not neither."
ONE_ID = "Pass batch_id or job_id, not both and not neither."
STARTED_HINT = (
    "The card shows the progress. When the user sees it, tell the user in one sentence and stop. "
    "The card names each image with a letter that stays the same for the whole conversation; "
    "images gives the letter of each job, in job order."
)
STILL_RUNNING_HINT = "Some jobs still run. Call cenini___check_generation again at once."
NO_PROVIDER_STATUS = (
    "No provider has a key. Ask the user to set OPENAI_API_KEY, OPENROUTER_API_KEY, FAL_KEY, "
    "REPLICATE_API_TOKEN or GEMINI_API_KEY in this server's env, then restart the server."
)

type ToolHandler = Callable[[LocalTools, Mapping[str, object]], Awaitable[ToolReply]]


def local_tool_catalog(
    provider_names: tuple[str, ...], default_provider: str | None
) -> ToolCatalog:
    """The packaged schemas with the providers of this computer named in each provider field."""
    template = _tool_schemas_text()
    providers = ", ".join(provider_names) or NO_PROVIDER_LISTED
    default = _effective_default_provider(default_provider, provider_names) or NO_PROVIDER_LISTED
    filled = template.replace("{providers}", providers).replace("{default_provider}", default)
    return ToolCatalog.model_validate_json(filled)


@cache
def _tool_schemas_text() -> str:
    return (files(__package__) / TOOL_SCHEMAS_FILE).read_text(encoding="utf-8")


def _effective_default_provider(
    default_provider: str | None, provider_names: tuple[str, ...]
) -> str | None:
    return default_provider or next(iter(provider_names), None)


class LocalTools:
    """Routes a tool name to its handler and turns every expected failure into a reply."""

    def __init__(
        self,
        *,
        generator: LocalGenerator,
        jobs: LocalJobs,
        catalog: ModelCatalog,
        provider_names: tuple[str, ...],
        default_provider: str | None,
        output_dir: Path,
        client: httpx.AsyncClient,
    ) -> None:
        self.generator = generator
        self.jobs = jobs
        self.catalog = catalog
        self.provider_names = provider_names
        self.default_provider = default_provider
        self.output_dir = output_dir
        self.client = client

    async def call(
        self,
        tool_name: str,
        arguments: Mapping[str, object],
        *,
        client: ClientFeatures = NO_CLIENT_FEATURES,
        answer: ConfirmationAnswer | None = None,
    ) -> ToolReply:
        """The local tools delete nothing, so they never ask the user to confirm."""
        handler = HANDLERS.get(tool_name.removeprefix(TOOL_PREFIX))
        if handler is None:
            return ToolReply.failure(f"unknown tool {tool_name}")
        try:
            return await handler(self, arguments)
        except ArgumentsError as error:
            return ToolReply.failure(f"invalid arguments: {error}")
        except ImageMcpError as error:
            return ToolReply.failure(str(error))


async def generate_image(tools: LocalTools, raw_arguments: Mapping[str, object]) -> ToolReply:
    arguments = GenerateImageArguments.model_validate(raw_arguments)
    requests = [await _generation_request(item, tools.client) for item in _image_items(arguments)]
    for request in requests:
        tools.generator.provider_for(request)
    batch = tools.jobs.start_batch(requests)
    started_view = GenerationStartedAppView(
        view=GENERATIONS_VIEW,
        tool_prefix=TOOL_PREFIX,
        session=batch.session,
        batch_id=batch.batch_id,
        job_ids=list(batch.job_ids),
        first_sequence=batch.first_sequence,
        capabilities=LOCAL_CAPABILITIES,
    )
    started_reply = {
        "batch_id": batch.batch_id,
        "job_ids": list(batch.job_ids),
        "images": [
            image_letter(batch.first_sequence + position) for position in range(len(batch.job_ids))
        ],
        "session": batch.session,
        "output_dir": str(tools.output_dir),
    }
    return ToolReply(
        blocks=(json.dumps(started_reply), STARTED_HINT),
        structured=started_view,
    )


async def check_generation(tools: LocalTools, raw_arguments: Mapping[str, object]) -> ToolReply:
    arguments = CheckGenerationArguments.model_validate(raw_arguments)
    has_one_id = (arguments.batch_id is None) != (arguments.job_id is None)
    if not has_one_id:
        raise ValidationError(ONE_ID)
    if arguments.batch_id is not None:
        jobs = await tools.jobs.wait_for_batch(arguments.batch_id, arguments.wait_seconds)
    else:
        assert arguments.job_id is not None  # has_one_id holds exactly one of them
        jobs = [await tools.jobs.wait_for_job(arguments.job_id, arguments.wait_seconds)]
    job_results = [_job_result(job) for job in jobs]
    blocks: tuple[str, ...] = (json_text({"jobs": job_results}),)
    if any(job.state == "running" for job in jobs):
        blocks = (*blocks, STILL_RUNNING_HINT)
    return ToolReply(blocks=blocks)


async def check_status(tools: LocalTools, raw_arguments: Mapping[str, object]) -> ToolReply:
    CheckStatusArguments.model_validate(raw_arguments)
    providers = [
        _provider_status(provider_name, tools) for provider_name in DEFAULT_MODEL_BY_PROVIDER
    ]
    status: dict[str, object] = {
        "ready": bool(tools.provider_names),
        "providers": providers,
        "default_provider": _effective_default_provider(
            tools.default_provider, tools.provider_names
        ),
        "output_dir": str(tools.output_dir),
    }
    if not tools.provider_names:
        status["message"] = NO_PROVIDER_STATUS
    return ToolReply(blocks=(json_text(status),))


async def generation_feed(tools: LocalTools, raw_arguments: Mapping[str, object]) -> ToolReply:
    arguments = GenerationFeedArguments.model_validate(raw_arguments)
    listed_at_ms = now_ms()
    entries = [
        _entry_view(job, listed_at_ms)
        for job in tools.jobs.feed(arguments.session, arguments.since_ms)
    ]
    feed_view = GenerationsAppView(
        view=GENERATIONS_VIEW,
        tool_prefix=TOOL_PREFIX,
        session=arguments.session,
        now_ms=listed_at_ms,
        capabilities=LOCAL_CAPABILITIES,
        entries=entries,
    )
    summary = {"session": arguments.session, "entries": len(entries)}
    return ToolReply(blocks=(json.dumps(summary),), structured=feed_view)


HANDLERS: Mapping[str, ToolHandler] = {
    "generate_image": generate_image,
    "check_generation": check_generation,
    "check_status": check_status,
    "generation_feed": generation_feed,
}


def _image_items(arguments: GenerateImageArguments) -> list[ImageFields]:
    """One field set per image; a field set on an item replaces the shared top-level one."""
    has_scene = arguments.scene is not None
    has_images = bool(arguments.images)
    if has_scene == has_images:
        raise ValidationError(SCENE_OR_IMAGES)
    shared = ImageFields.model_validate(arguments.model_dump(exclude={"images"}))
    if arguments.images is None:
        return [shared]
    return [
        shared.model_copy(update=item.model_dump(exclude_none=True)) for item in arguments.images
    ]


async def _generation_request(fields: ImageFields, client: httpx.AsyncClient) -> GenerationRequest:
    input_images = await asyncio.gather(
        *(_input_image(entry, client) for entry in fields.input_images or [])
    )
    return GenerationRequest(
        scene=fields.scene or "",
        description=fields.description,
        provider=fields.provider,
        model=fields.model,
        aspect_ratio=fields.aspect_ratio,
        resolution=fields.resolution,
        quality=fields.quality,
        transparency=fields.transparency,
        output_format=fields.output_format,
        input_images=tuple(input_images),
        seed=fields.seed,
    )


async def _input_image(entry: str, client: httpx.AsyncClient) -> InputImage:
    """Every input reaches the provider as base64: the OpenAI and Gemini APIs take no URL."""
    image_bytes = await _image_bytes(entry, client)
    inspected = await inspect_image_async(image_bytes, INPUT_IMAGE_LIMITS)
    return InputImage(
        b64=base64.b64encode(inspected.data).decode(), media_type=inspected.media_type
    )


async def _image_bytes(entry: str, client: httpx.AsyncClient) -> bytes:
    if entry.startswith(URL_PREFIXES):
        return await download_image(
            client,
            entry,
            provider_name=INPUT_IMAGE_SOURCE,
            max_bytes=INPUT_IMAGE_LIMITS.max_bytes,
            timeout_seconds=DOWNLOAD_TIMEOUT_SECONDS,
        )
    is_data_url = entry.startswith(DATA_URL_PREFIX)
    is_file_path = not is_data_url and Path(entry).is_absolute()
    if is_file_path:
        return await asyncio.to_thread(_read_image_file, Path(entry))
    raw_base64 = entry.split(",", 1)[-1] if is_data_url else entry
    try:
        return base64.b64decode(raw_base64, validate=True)
    except (binascii.Error, ValueError) as error:
        raise ValidationError(
            "input_images entries must be http(s) URLs, base64, data URLs or absolute file paths"
        ) from error


def _read_image_file(path: Path) -> bytes:
    """Only a regular file within the size limit: a device or FIFO path would block or never end."""
    try:
        file_status = path.stat()
    except OSError as error:
        raise ValidationError(f"cannot read the input image file {path}: {error}") from error
    is_readable_image_file = (
        stat.S_ISREG(file_status.st_mode) and file_status.st_size <= INPUT_IMAGE_LIMITS.max_bytes
    )
    if not is_readable_image_file:
        raise ValidationError(
            f"{path} is not an image file within {INPUT_IMAGE_LIMITS.max_bytes} bytes"
        )
    try:
        return path.read_bytes()
    except OSError as error:
        raise ValidationError(f"cannot read the input image file {path}: {error}") from error


def _provider_status(provider_name: str, tools: LocalTools) -> dict[str, object]:
    is_ready = provider_name in tools.provider_names
    models = tools.catalog.models_for(provider_name)
    status: dict[str, object] = {"name": provider_name, "ready": is_ready}
    if not is_ready:
        return status
    status["default_model"] = DEFAULT_MODEL_BY_PROVIDER[provider_name]
    status["model_count"] = len(models)
    status["top_models"] = [model.model_id for model in models[:TOP_MODEL_COUNT]]
    return status


def _job_result(job: LocalJob) -> dict[str, object]:
    job_result: dict[str, object] = {
        "job_id": job.job_id,
        "image": image_letter(job.sequence),
        "state": job.state,
    }
    if job.error is not None:
        job_result["error"] = job.error
    generation = job.result
    if generation is None:
        return job_result
    job_result.update(
        generation_id=generation.generation_id,
        provider=generation.provider,
        model=generation.model,
        downgrades=list(generation.downgrades),
        cost=generation.cost,
        images=[_image_result(image) for image in generation.images],
    )
    return job_result


def _image_result(image: LocalImage) -> dict[str, object]:
    return {
        "index": image.index,
        "path": str(image.path),
        "media_type": image.media_type,
        "width": image.width,
        "height": image.height,
    }


def _entry_view(job: LocalJob, listed_at_ms: int) -> GenerationEntryView:
    request = job.request
    generation = job.result
    finished_at_ms = listed_at_ms if job.state == "running" else job.updated_at_ms
    return GenerationEntryView(
        job_id=job.job_id,
        state=job.state,
        created_at_ms=job.created_at_ms,
        elapsed_seconds=(finished_at_ms - job.created_at_ms) / MILLISECONDS_PER_SECOND,
        scene=request.scene,
        description=request.description or "",
        style=None,
        provider=generation.provider if generation else request.provider,
        model=generation.model if generation else request.model,
        params={
            "aspect_ratio": request.aspect_ratio,
            "resolution": request.resolution,
            "quality": request.quality,
            "output_format": request.output_format,
        },
        generation_id=generation.generation_id if generation else None,
        duration_seconds=generation.duration_seconds if generation else None,
        downgrades=list(generation.downgrades) if generation else [],
        error=job.error,
        images=[_image_view(image) for image in generation.images] if generation else [],
        sequence=job.sequence,
    )


def _image_view(image: LocalImage) -> GenerationImageView:
    return GenerationImageView(
        index=image.index,
        width=image.width,
        height=image.height,
        media_type=image.media_type,
        thumb_url=image.thumb_data_uri,
        url=None,
        path=str(image.path),
        saved=True,
    )
