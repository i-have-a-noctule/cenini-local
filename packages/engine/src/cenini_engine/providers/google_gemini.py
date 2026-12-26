import base64
from typing import Any

import httpx

from ..domain import (
    DEFAULT_IMAGE_MEDIA_TYPE,
    EffectiveRequest,
    ModelCapabilities,
    ProviderError,
    ProviderImage,
    ProviderOutput,
    ValidationError,
)
from ..redaction import redacted_url
from .http_client import post_json
from .usage import numeric_usage

GEMINI_API_BASE_URL = "https://generativelanguage.googleapis.com"
INTERACTIONS_PATH = "/v1beta/interactions"
GOOGLE_OUTPUT_MIME_PREFIX = "image/"


class GoogleGeminiProvider:
    name = "google"

    def __init__(
        self,
        client: httpx.AsyncClient,
        api_key: str | None,
        *,
        timeout_seconds: float,
        base_url: str = GEMINI_API_BASE_URL,
    ) -> None:
        if not api_key:
            raise ProviderError(self.name, "api key not configured")
        self._api_key = api_key
        self._client = client
        self._timeout = timeout_seconds
        self._interactions_url = f"{base_url}{INTERACTIONS_PATH}"

    async def generate(
        self, request: EffectiveRequest, capabilities: ModelCapabilities
    ) -> ProviderOutput:
        response = await post_json(
            self._client,
            self.name,
            self._interactions_url,
            headers={"x-goog-api-key": self._api_key},
            payload={
                "model": request.model,
                "input": _content_blocks(request, capabilities, self.name),
                "response_format": _response_format(request),
            },
            timeout=self._timeout,
        )
        image_block = _find_image_block(response)
        if image_block is None:
            raise ProviderError(self.name, f"no image data in response: {response}")
        generated_image = ProviderImage(
            data=base64.b64decode(image_block["data"]),
            media_type=image_block.get("mime_type", DEFAULT_IMAGE_MEDIA_TYPE),
        )
        return ProviderOutput(
            images=(generated_image,),
            model=request.model,
            usage=numeric_usage(response.get("usage")),
        )


def _content_blocks(
    request: EffectiveRequest, capabilities: ModelCapabilities, provider_name: str
) -> list[dict[str, object]]:
    content_blocks: list[dict[str, object]] = [{"type": "text", "text": request.prompt}]
    reference_images = request.input_images[: capabilities.max_reference_images]
    for input_image in reference_images:
        image_b64 = input_image.raw_b64()
        if image_b64 is None:
            raise ValidationError(
                f"provider {provider_name!r} accepts base64 input images only; "
                f"got url: {redacted_url(input_image.url or '')}"
            )
        content_blocks.append(
            {"type": "image", "mime_type": input_image.media_type, "data": image_b64}
        )
    return content_blocks


def _response_format(request: EffectiveRequest) -> dict[str, object]:
    size_plan = request.size_plan
    aspect_ratio = size_plan.aspect_ratio if size_plan else request.aspect_ratio
    tier = size_plan.tier if size_plan else request.resolution
    response_format: dict[str, object] = {
        "type": "image",
        "aspect_ratio": str(aspect_ratio),
        "image_size": str(tier),
    }
    if request.quality_plan is not None:
        response_format.update(request.quality_plan.payload)
    if request.native_format is not None:
        response_format["mime_type"] = f"{GOOGLE_OUTPUT_MIME_PREFIX}{request.native_format}"
    return response_format


def _find_image_block(response: dict[str, Any]) -> dict[str, Any] | None:
    output = response.get("output")
    if isinstance(output, dict):
        output = output.get("content", output.get("parts"))
    blocks = output if isinstance(output, list) else [output]
    for block in blocks:
        if isinstance(block, dict) and isinstance(block.get("data"), str):
            return block
    return None
