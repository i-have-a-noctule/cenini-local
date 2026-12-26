import asyncio
import time
from math import log
from typing import Any

import httpx

from ..domain import (
    DEFAULT_IMAGE_MEDIA_TYPE,
    AspectRatio,
    EffectiveRequest,
    ModelCapabilities,
    ProviderError,
    ProviderImage,
    ProviderOutput,
    ProviderTimeout,
    aspect_ratio_value,
    provider_tier,
)
from .background import background_value
from .http_client import get_json, post_json
from .image_fields import image_field_values

FAL_QUEUE_BASE_URL = "https://queue.fal.run"
POLL_INTERVAL_SECONDS = 2.0
COMPLETED_STATE = "COMPLETED"
IN_FLIGHT_STATES = {"IN_QUEUE", "IN_PROGRESS"}
FAL_PRESET_FOR_ASPECT_RATIO = {
    "1:1": "square_hd",
    "4:3": "landscape_4_3",
    "3:4": "portrait_4_3",
    "16:9": "landscape_16_9",
    "9:16": "portrait_16_9",
}
FAL_PRESET_RATIO = {
    preset: aspect_ratio_value(aspect_ratio)
    for aspect_ratio, preset in FAL_PRESET_FOR_ASPECT_RATIO.items()
}


class FalAIProvider:
    name = "fal"

    def __init__(
        self,
        client: httpx.AsyncClient,
        api_key: str | None,
        *,
        timeout_seconds: float,
        base_url: str = FAL_QUEUE_BASE_URL,
    ) -> None:
        if not api_key:
            raise ProviderError(self.name, "api key not configured")
        self._api_key = api_key
        self._client = client
        self._timeout = timeout_seconds
        self._queue_base_url = base_url

    async def generate(
        self, request: EffectiveRequest, capabilities: ModelCapabilities
    ) -> ProviderOutput:
        headers = {"Authorization": f"Key {self._api_key}"}
        deadline = time.monotonic() + self._timeout
        submission = await post_json(
            self._client,
            self.name,
            f"{self._queue_base_url}/{request.model}",
            headers=headers,
            payload=_queue_payload(request, capabilities),
            timeout=self._timeout,
        )
        status_url = submission.get("status_url")
        response_url = submission.get("response_url")
        if not status_url or not response_url:
            raise ProviderError(self.name, "queue submission missing status_url/response_url")
        await self._await_completed_submission(headers, status_url, deadline)
        generation_result = await get_json(
            self._client,
            self.name,
            response_url,
            headers=headers,
            timeout=self._timeout,
        )
        images = _generation_images(generation_result)
        return ProviderOutput(images=images, model=request.model, usage={"images": len(images)})

    async def _await_completed_submission(
        self, headers: dict[str, str], status_url: str, deadline: float
    ) -> None:
        while True:
            # logs=0 keeps fal from replaying worker logs inside the status payload.
            queue_status = await get_json(
                self._client,
                self.name,
                f"{status_url}?logs=0",
                headers=headers,
                timeout=self._timeout,
            )
            queue_state = queue_status.get("status")
            if queue_state == COMPLETED_STATE:
                return
            if queue_state not in IN_FLIGHT_STATES:
                raise ProviderError(self.name, f"queue status {queue_state}: {queue_status}")
            if time.monotonic() >= deadline:
                raise ProviderTimeout(
                    self.name,
                    f"generation did not complete within {self._timeout}s",
                )
            await asyncio.sleep(POLL_INTERVAL_SECONDS)


def _queue_payload(request: EffectiveRequest, capabilities: ModelCapabilities) -> dict[str, object]:
    payload: dict[str, object] = {"prompt": request.prompt, "num_images": request.images_per_call}
    _apply_size(payload, request, capabilities)
    if request.quality_plan is not None:
        payload.update(request.quality_plan.payload)
    if request.native_format is not None:
        payload["output_format"] = str(request.native_format)
    if capabilities.background_param is not None:
        payload[capabilities.background_param] = background_value(request)
    if request.seed is not None:
        payload["seed"] = request.seed
        _keep_seed_deterministic(payload, capabilities)
    _suppress_default_watermark(payload, capabilities)
    payload.update(image_field_values(capabilities.image_inputs, request.input_images))
    return payload


def _apply_size(
    payload: dict[str, object], request: EffectiveRequest, capabilities: ModelCapabilities
) -> None:
    size_plan = request.size_plan
    spec = capabilities.size_spec
    if size_plan is None:
        payload["aspect_ratio"] = str(request.aspect_ratio)
        return
    if spec is None:
        if capabilities.aspect_ratios:
            payload["aspect_ratio"] = str(size_plan.aspect_ratio)
        else:
            payload["image_size"] = {"width": size_plan.width, "height": size_plan.height}
        return
    modes = spec.modes
    if "tiers" in modes or "resolution" in modes:
        payload["resolution"] = provider_tier(size_plan.tier, spec.tiers)
    elif "presets" in modes:
        payload["image_size"] = _fal_preset(size_plan.aspect_ratio)
    elif "aspect_ratio" in modes:
        payload["aspect_ratio"] = str(size_plan.aspect_ratio)
    else:
        payload["image_size"] = {"width": size_plan.width, "height": size_plan.height}


def _keep_seed_deterministic(payload: dict[str, object], capabilities: ModelCapabilities) -> None:
    prompt_enhance = capabilities.prompt_enhance
    if prompt_enhance is not None:
        payload[prompt_enhance.param] = prompt_enhance.off_value


def _suppress_default_watermark(
    payload: dict[str, object], capabilities: ModelCapabilities
) -> None:
    watermark = capabilities.watermark
    if watermark is not None and watermark.default_on:
        payload[watermark.param] = watermark.off_value


def _generation_images(generation_result: dict[str, Any]) -> tuple[ProviderImage, ...]:
    return tuple(
        ProviderImage(
            url=entry["url"],
            media_type=entry.get("content_type", DEFAULT_IMAGE_MEDIA_TYPE),
            width=entry.get("width"),
            height=entry.get("height"),
        )
        for entry in generation_result.get("images", [])
    )


def _fal_preset(aspect_ratio: AspectRatio) -> str:
    exact_preset = FAL_PRESET_FOR_ASPECT_RATIO.get(str(aspect_ratio))
    if exact_preset is not None:
        return exact_preset
    requested_ratio = aspect_ratio_value(str(aspect_ratio))
    return min(
        FAL_PRESET_RATIO,
        key=lambda candidate: abs(log(FAL_PRESET_RATIO[candidate] / requested_ratio)),
    )
