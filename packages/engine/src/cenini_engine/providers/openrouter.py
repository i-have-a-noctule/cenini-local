import base64

import httpx

from ..domain import (
    DEFAULT_IMAGE_MEDIA_TYPE,
    EffectiveRequest,
    ModelCapabilities,
    ProviderError,
    ProviderImage,
    ProviderOutput,
)
from .http_client import post_json
from .usage import numeric_usage

OPENROUTER_API_BASE_URL = "https://openrouter.ai/api"
IMAGES_PATH = "/v1/images"
PAYMENT_REQUIRED_STATUS = 402
ACCOUNT_BALANCE_LIMIT_SOURCE = "openrouter_credits"
IMAGE_API_PREAUTHORIZATION_MESSAGE = (
    "Insufficient credits. The OpenRouter Image API needs more than $1 of available credit "
    "before each image request, whatever the image costs; the real cost is billed after. "
    "Add credits at https://openrouter.ai/settings/credits"
)


class OpenRouterImageProvider:
    name = "openrouter"

    def __init__(
        self,
        client: httpx.AsyncClient,
        api_key: str | None,
        *,
        timeout_seconds: float,
        base_url: str = OPENROUTER_API_BASE_URL,
    ) -> None:
        if not api_key:
            raise ProviderError(self.name, "api key not configured")
        self._api_key = api_key
        self._client = client
        self._timeout = timeout_seconds
        self._images_url = f"{base_url}{IMAGES_PATH}"

    async def generate(
        self, request: EffectiveRequest, capabilities: ModelCapabilities
    ) -> ProviderOutput:
        try:
            response = await post_json(
                self._client,
                self.name,
                self._images_url,
                headers={"Authorization": f"Bearer {self._api_key}"},
                payload=_payload(request, capabilities),
                timeout=self._timeout,
            )
        except ProviderError as error:
            if _balance_below_image_preauthorization(error):
                raise ProviderError(
                    self.name, IMAGE_API_PREAUTHORIZATION_MESSAGE, status=error.status, billing=True
                ) from error
            error.billing = error.status == PAYMENT_REQUIRED_STATUS
            raise
        try:
            images = tuple(
                ProviderImage(
                    data=base64.b64decode(entry["b64_json"]),
                    media_type=entry.get("media_type", DEFAULT_IMAGE_MEDIA_TYPE),
                )
                for entry in response.get("data", [])
            )
        except (KeyError, ValueError) as error:
            raise ProviderError(self.name, f"unexpected response shape: {response}") from error
        return ProviderOutput(
            images=images, model=request.model, usage=numeric_usage(response.get("usage"))
        )


def _balance_below_image_preauthorization(error: ProviderError) -> bool:
    return error.status == PAYMENT_REQUIRED_STATUS and ACCOUNT_BALANCE_LIMIT_SOURCE in str(error)


def _payload(request: EffectiveRequest, capabilities: ModelCapabilities) -> dict[str, object]:
    payload: dict[str, object] = {
        "model": request.model,
        "prompt": request.prompt,
        "n": request.images_per_call,
    }
    _apply_size(payload, request)
    _apply_quality(payload, request, capabilities)
    if request.native_format is not None:
        payload["output_format"] = str(request.native_format)
    if capabilities.transparency:
        payload["background"] = "transparent" if request.transparency else "opaque"
    references = request.input_images[: capabilities.max_reference_images]
    if references:
        payload["input_references"] = [
            {"type": "image_url", "image_url": {"url": image.to_data_url()}} for image in references
        ]
    if request.seed is not None:
        payload["seed"] = request.seed
        _keep_seed_deterministic(payload, capabilities)
    _suppress_default_watermark(payload, capabilities)
    return payload


def _apply_size(payload: dict[str, object], request: EffectiveRequest) -> None:
    size_plan = request.size_plan
    if size_plan is None:
        payload["aspect_ratio"] = str(request.aspect_ratio)
        payload["resolution"] = str(request.resolution)
        return
    payload["size"] = f"{size_plan.width}x{size_plan.height}"
    payload["aspect_ratio"] = str(size_plan.aspect_ratio)
    payload["resolution"] = str(size_plan.tier)


def _apply_quality(
    payload: dict[str, object], request: EffectiveRequest, capabilities: ModelCapabilities
) -> None:
    quality_plan = request.quality_plan
    if quality_plan is None:
        payload["quality"] = str(request.quality)
        return
    payload.update(quality_plan.payload)
    quality_knobs = capabilities.quality_knobs
    accepts_enum_quality = quality_knobs is None or quality_knobs.knob == "enum"
    quality_requested = quality_plan.quality is not None
    if accepts_enum_quality and quality_requested and "quality" not in payload:
        payload["quality"] = str(quality_plan.quality)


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
