import asyncio
import time
from typing import Any

import httpx

from ..domain import (
    DEFAULT_IMAGE_MEDIA_TYPE,
    EffectiveRequest,
    ModelCapabilities,
    ProviderError,
    ProviderImage,
    ProviderOutput,
    ProviderTimeout,
    provider_tier,
)
from ..domain.size_plans import nearest_megapixel_tier
from .background import background_value
from .http_client import get_json, post_json
from .image_fields import image_field_values

REPLICATE_API_BASE_URL = "https://api.replicate.com"
PREDICTIONS_PATH = "/v1/models/{model}/predictions"
POLL_INTERVAL_SECONDS = 2.0
TERMINAL_STATES = {"succeeded", "failed", "canceled"}
SUCCEEDED_STATE = "succeeded"
# Prefer: wait=60 asks Replicate to hold the POST open (up to a minute) until the
# prediction finishes, so most generations come back without a single poll.
SERVER_SIDE_WAIT_HEADER = {"Prefer": "wait=60"}


class ReplicateProvider:
    name = "replicate"

    def __init__(
        self,
        client: httpx.AsyncClient,
        api_key: str | None,
        *,
        timeout_seconds: float,
        base_url: str = REPLICATE_API_BASE_URL,
    ) -> None:
        if not api_key:
            raise ProviderError(self.name, "api key not configured")
        self._api_token = api_key
        self._client = client
        self._timeout = timeout_seconds
        self._predictions_url = f"{base_url}{PREDICTIONS_PATH}"

    async def generate(
        self, request: EffectiveRequest, capabilities: ModelCapabilities
    ) -> ProviderOutput:
        headers = {
            "Authorization": f"Bearer {self._api_token}",
            "Content-Type": "application/json",
            **SERVER_SIDE_WAIT_HEADER,
        }
        deadline = time.monotonic() + self._timeout
        prediction = await post_json(
            self._client,
            self.name,
            self._predictions_url.format(model=request.model),
            headers=headers,
            payload={"input": _model_input(request, capabilities)},
            timeout=self._timeout,
        )
        prediction = await self._await_terminal_prediction(prediction, headers, deadline)
        status = prediction.get("status")
        if status != SUCCEEDED_STATE:
            raise ProviderError(self.name, str(prediction.get("error") or status))
        image_urls = _output_urls(prediction.get("output"))
        if not image_urls:
            raise ProviderError(
                self.name, f"no image in prediction output: {prediction.get('output')}"
            )
        images = tuple(
            ProviderImage(url=url, media_type=DEFAULT_IMAGE_MEDIA_TYPE) for url in image_urls
        )
        usage = _prediction_usage(prediction, len(image_urls))
        return ProviderOutput(images=images, model=request.model, usage=usage)

    async def _await_terminal_prediction(
        self, prediction: dict[str, Any], headers: dict[str, str], deadline: float
    ) -> dict[str, Any]:
        while prediction.get("status") not in TERMINAL_STATES:
            poll_url = (prediction.get("urls") or {}).get("get")
            if not poll_url:
                raise ProviderError(self.name, f"prediction missing urls.get: {prediction}")
            if time.monotonic() >= deadline:
                raise ProviderTimeout(
                    self.name, f"prediction did not finish within {self._timeout}s"
                )
            await asyncio.sleep(POLL_INTERVAL_SECONDS)
            prediction = await get_json(
                self._client,
                self.name,
                poll_url,
                headers=headers,
                timeout=self._timeout,
            )
        return prediction


def _model_input(request: EffectiveRequest, capabilities: ModelCapabilities) -> dict[str, object]:
    model_input: dict[str, object] = {
        "prompt": request.prompt,
        "num_outputs": request.images_per_call,
    }
    _apply_size(model_input, request, capabilities)
    if request.quality_plan is not None:
        model_input.update(request.quality_plan.payload)
    if request.native_format is not None:
        model_input["output_format"] = str(request.native_format)
    if capabilities.background_param is not None:
        model_input[capabilities.background_param] = background_value(request)
    if request.seed is not None:
        model_input["seed"] = request.seed
        _keep_seed_deterministic(model_input, capabilities)
    _suppress_default_watermark(model_input, capabilities)
    model_input.update(image_field_values(capabilities.image_inputs, request.input_images))
    return model_input


def _apply_size(
    model_input: dict[str, object], request: EffectiveRequest, capabilities: ModelCapabilities
) -> None:
    size_plan = request.size_plan
    spec = capabilities.size_spec
    if size_plan is None:
        model_input["aspect_ratio"] = str(request.aspect_ratio)
        return
    if spec is None:
        model_input["aspect_ratio"] = str(size_plan.aspect_ratio)
        return
    modes = spec.modes
    tiers = spec.tiers
    if "whitelist" in modes:
        model_input[spec.size_param] = f"{size_plan.width}x{size_plan.height}"
        return
    if "aspect_ratio" in modes:
        model_input["aspect_ratio"] = str(size_plan.aspect_ratio)
    if "ratio_size" in modes:
        model_input["size"] = str(size_plan.aspect_ratio)
    if "megapixels" in modes and tiers:
        model_input["megapixels"] = nearest_megapixel_tier(size_plan, tiers)
        return
    if "tiers" in modes or "resolution" in modes:
        tier_param = "resolution" if "resolution" in modes else "size"
        model_input[tier_param] = provider_tier(size_plan.tier, tiers)
        return
    takes_exact_pixels = "pixels" in modes and not any(
        mode in modes for mode in ("tiers", "resolution", "megapixels")
    )
    if takes_exact_pixels:
        model_input["width"] = size_plan.width
        model_input["height"] = size_plan.height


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


def _output_urls(output: object) -> list[str]:
    if isinstance(output, str):
        return [output]
    if not isinstance(output, list):
        return []
    urls = []
    for entry in output:
        if isinstance(entry, str):
            urls.append(entry)
        elif isinstance(entry, dict) and isinstance(entry.get("url"), str):
            urls.append(entry["url"])
    return urls


def _prediction_usage(prediction: dict[str, Any], image_count: int) -> dict[str, float]:
    usage: dict[str, float] = {"images": float(image_count)}
    predict_time = (prediction.get("metrics") or {}).get("predict_time")
    if isinstance(predict_time, (int, float)):
        usage["predict_time"] = float(predict_time)
    return usage
