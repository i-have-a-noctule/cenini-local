import asyncio
import time
from collections.abc import Mapping

import httpx
from cenini_engine.domain import (
    AspectRatio,
    EffectiveRequest,
    GenerationRequest,
    ModelCapabilities,
    ModelCatalog,
    OutputFormat,
    ProviderImage,
    Quality,
    RequestDefaults,
    Resolution,
    TransformOptions,
)
from cenini_engine.domain.ids import new_ulid
from cenini_engine.pipeline.cost_estimator import estimate_cost
from cenini_engine.pipeline.image_downloader import download_image
from cenini_engine.pipeline.image_intake import MEDIA_TYPE_BY_INTAKE_FORMAT, detect_format
from cenini_engine.pipeline.image_transform import apply_transform, probe_dimensions
from cenini_engine.pipeline.prompt_composer import StyleReference, compose
from cenini_engine.pipeline.request_normalizer import (
    normalize,
    validate_input_count,
    validate_scene,
)
from cenini_engine.pipeline.runner import ProviderRunner
from cenini_engine.providers.ports import AsyncImageProvider

from .errors import NoProviderConfiguredError, ProviderNotReadyError
from .files import ImageFiles, thumbnail_data_uri
from .schemas import LocalImage, LocalResult

LOCAL_REQUEST_DEFAULTS = RequestDefaults(
    aspect_ratio=AspectRatio("1:1"),
    resolution=Resolution("1K"),
    quality=Quality.AUTO,
    transparency=False,
    output_format=OutputFormat.PNG,
)
DEFAULT_MODEL_BY_PROVIDER: Mapping[str, str] = {
    "openai": "gpt-image-2.5-flare",
    "openrouter": "openai/gpt-image-2.5-flare",
    "fal": "fal-ai/flux/dev",
    "replicate": "luma/photon-flash",
    "google": "gemini-nano-banana-2.1",
}
DOWNLOAD_MAX_BYTES = 15_000_000
NO_STYLE_REFERENCES: tuple[StyleReference, ...] = ()
DOWNLOAD_TIMEOUT_SECONDS = 30


class LocalGenerator:
    """One image request, start to end: compose, normalize, call the provider, save the files.
    It runs the engine pipeline with no credits, styles, boxes or prompt guard."""

    def __init__(
        self,
        *,
        providers: Mapping[str, AsyncImageProvider],
        catalog: ModelCatalog,
        runner: ProviderRunner,
        client: httpx.AsyncClient,
        files: ImageFiles,
        default_provider: str | None,
    ) -> None:
        self._providers = providers
        self._catalog = catalog
        self._runner = runner
        self._client = client
        self._files = files
        self._default_provider = default_provider

    def provider_for(self, request: GenerationRequest) -> tuple[str, ModelCapabilities]:
        if not self._providers:
            raise NoProviderConfiguredError
        provider_name = request.provider or self._default_provider or next(iter(self._providers))
        if provider_name not in self._providers:
            raise ProviderNotReadyError(provider_name, list(self._providers))
        model = request.model or DEFAULT_MODEL_BY_PROVIDER[provider_name]
        return provider_name, self._catalog.get(provider_name, model)

    async def generate_one(self, request: GenerationRequest) -> LocalResult:
        started_at = time.monotonic()
        validate_scene(request)
        provider_name, capabilities = self.provider_for(request)
        composed = compose(
            request.scene,
            request.description or "",
            NO_STYLE_REFERENCES,
            request.input_images,
            capabilities,
        )
        validate_input_count(capabilities, len(composed.agent_images))
        effective = normalize(
            request,
            capabilities,
            LOCAL_REQUEST_DEFAULTS,
            prompt=composed.prompt,
            input_images=composed.agent_images,
        )
        await self._files.ensure_writable()
        outputs, failed_calls = await self._runner.run(
            self._providers[provider_name], effective, capabilities
        )
        if not outputs:
            _, first_failure = failed_calls[0]
            raise first_failure
        generation_id = new_ulid()
        provider_images = [image for output in outputs for image in output.images]
        images = await asyncio.gather(
            *(
                self._save(provider_image, provider_name, effective, generation_id, index)
                for index, provider_image in enumerate(provider_images)
            )
        )
        cost, _ = estimate_cost(capabilities, outputs, effective)
        failure_notes = tuple(
            f"generation call {call_number}/{effective.call_count} failed: {failure}"
            for call_number, failure in failed_calls
        )
        return LocalResult(
            generation_id=generation_id,
            provider=provider_name,
            model=effective.model,
            images=tuple(images),
            downgrades=(*effective.downgrades, *composed.downgrades, *failure_notes),
            duration_seconds=time.monotonic() - started_at,
            cost=cost,
        )

    async def _save(
        self,
        provider_image: ProviderImage,
        provider_name: str,
        effective: EffectiveRequest,
        generation_id: str,
        index: int,
    ) -> LocalImage:
        image_bytes, media_type = await self._delivered_bytes(
            provider_image, provider_name, effective
        )
        path = await self._files.save(
            effective.base.scene, generation_id, index, image_bytes, media_type
        )
        dimensions = await probe_dimensions(image_bytes)
        return LocalImage(
            index=index,
            path=path,
            media_type=media_type,
            width=dimensions[0] if dimensions else provider_image.width,
            height=dimensions[1] if dimensions else provider_image.height,
            thumb_data_uri=await thumbnail_data_uri(image_bytes),
        )

    async def _delivered_bytes(
        self, provider_image: ProviderImage, provider_name: str, effective: EffectiveRequest
    ) -> tuple[bytes, str]:
        """The provider's bytes in the asked output_format; the format is read from the bytes,
        because some providers label every image png."""
        image_bytes = provider_image.data
        if image_bytes is None:
            assert provider_image.url is not None  # providers set exactly one of data / url
            image_bytes = await download_image(
                self._client,
                provider_image.url,
                provider_name=provider_name,
                max_bytes=DOWNLOAD_MAX_BYTES,
                timeout_seconds=DOWNLOAD_TIMEOUT_SECONDS,
            )
        returned_format = detect_format(image_bytes)
        if returned_format is None:
            return image_bytes, provider_image.media_type
        returned_media_type = MEDIA_TYPE_BY_INTAKE_FORMAT[returned_format]
        target_format = effective.output_format
        needs_conversion = target_format is not None and str(target_format) != returned_format
        if not needs_conversion:
            return image_bytes, returned_media_type
        converted = await apply_transform(
            image_bytes, TransformOptions(), returned_media_type, output_format=target_format
        )
        return converted.data, converted.media_type
