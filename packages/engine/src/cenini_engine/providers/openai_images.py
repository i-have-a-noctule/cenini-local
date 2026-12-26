import base64
from dataclasses import dataclass
from typing import Literal, Self

import openai
from openai import AsyncOpenAI
from openai.types import ImagesResponse

from ..domain import (
    INPUT_IMAGE_TOKENS,
    INPUT_TEXT_TOKENS,
    OUTPUT_IMAGE_TOKENS,
    OUTPUT_TEXT_TOKENS,
    EffectiveRequest,
    InputImage,
    ModelCapabilities,
    ProviderError,
    ProviderImage,
    ProviderOutput,
    ProviderTimeout,
)
from .reference_images import reference_bytes
from .usage import numeric_usage

AUTO_SIZE = "auto"
NO_SDK_RETRIES = 0
OPENAI_INPUT_TOKENS = "input_tokens"
OPENAI_OUTPUT_TOKENS = "output_tokens"
OPENAI_INPUT_DETAILS = "input_tokens_details"
OPENAI_OUTPUT_DETAILS = "output_tokens_details"
OPENAI_TEXT_TOKENS = "text_tokens"
OPENAI_IMAGE_TOKENS = "image_tokens"

PAYMENT_REQUIRED_STATUS = 402
BILLING_ERROR_CODES = frozenset(
    {"insufficient_quota", "billing_hard_limit_reached", "billing_not_active"}
)

OpenAIQuality = Literal["low", "medium", "high", "auto"]
OpenAIBackground = Literal["transparent", "auto"]
OpenAIOutputFormat = Literal["png", "webp", "jpeg"]
DEFAULT_OUTPUT_FORMAT: OpenAIOutputFormat = "png"
OPENAI_OUTPUT_FORMATS: dict[str, OpenAIOutputFormat] = {
    "png": "png",
    "webp": "webp",
    "jpeg": "jpeg",
}

type ReferenceFile = tuple[str, bytes, str]


def openai_client(api_key: str, *, base_url: str, timeout_seconds: float) -> AsyncOpenAI:
    """One per call: the pool must close inside the event loop of the invocation."""
    return AsyncOpenAI(
        api_key=api_key, base_url=base_url, max_retries=NO_SDK_RETRIES, timeout=timeout_seconds
    )


@dataclass(frozen=True)
class OpenAIImageRequest:
    """One OpenAI Images API call: a generation, or an edit when reference images come along."""

    model: str
    prompt: str
    size: str
    quality: OpenAIQuality
    image_count: int
    output_format: OpenAIOutputFormat
    background: OpenAIBackground
    reference_files: tuple[ReferenceFile, ...]

    @classmethod
    def from_effective(
        cls,
        request: EffectiveRequest,
        capabilities: ModelCapabilities,
        *,
        model: str,
        quality: OpenAIQuality,
    ) -> Self:
        return cls(
            model=model,
            prompt=request.prompt,
            size=_size(request),
            quality=quality,
            image_count=request.images_per_call,
            output_format=_output_format(request),
            background=_background(request, capabilities),
            reference_files=_reference_files(
                request.input_images[: capabilities.max_reference_images]
            ),
        )

    async def send(self, sdk: AsyncOpenAI, provider_name: str) -> ProviderOutput:
        try:
            response = await self._call(sdk)
        except openai.APITimeoutError as error:
            raise ProviderTimeout(provider_name, "the OpenAI engine timed out") from error
        except openai.APIConnectionError as error:
            raise ProviderTimeout(provider_name, "the OpenAI engine is unreachable") from error
        except openai.APIStatusError as error:
            raise ProviderError(
                provider_name,
                _status_message(error),
                status=error.status_code,
                billing=_is_billing_failure(error),
            ) from error
        return ProviderOutput(
            images=_images(response),
            model=self.model,
            usage=response_usage(response),
        )

    async def _call(self, sdk: AsyncOpenAI) -> ImagesResponse:
        if self.reference_files:
            return await sdk.images.edit(
                image=list(self.reference_files),
                model=self.model,
                prompt=self.prompt,
                size=self.size,
                quality=self.quality,
                n=self.image_count,
                output_format=self.output_format,
                background=self.background,
            )
        return await sdk.images.generate(
            model=self.model,
            prompt=self.prompt,
            size=self.size,
            quality=self.quality,
            n=self.image_count,
            output_format=self.output_format,
            background=self.background,
        )


def _size(request: EffectiveRequest) -> str:
    plan = request.size_plan
    return f"{plan.width}x{plan.height}" if plan else AUTO_SIZE


def _output_format(request: EffectiveRequest) -> OpenAIOutputFormat:
    native_format = str(request.native_format or DEFAULT_OUTPUT_FORMAT)
    return OPENAI_OUTPUT_FORMATS.get(native_format, DEFAULT_OUTPUT_FORMAT)


def _background(request: EffectiveRequest, capabilities: ModelCapabilities) -> OpenAIBackground:
    draws_transparency = request.transparency and capabilities.transparency
    return "transparent" if draws_transparency else "auto"


def _reference_files(images: tuple[InputImage, ...]) -> tuple[ReferenceFile, ...]:
    return tuple(
        (f"reference-{position}", reference_bytes(input_image), input_image.media_type)
        for position, input_image in enumerate(images)
    )


def _images(response: ImagesResponse) -> tuple[ProviderImage, ...]:
    media_type = f"image/{response.output_format or DEFAULT_OUTPUT_FORMAT}"
    return tuple(
        ProviderImage(data=base64.b64decode(image.b64_json), media_type=media_type)
        for image in response.data or ()
        if image.b64_json
    )


def response_usage(response: ImagesResponse) -> dict[str, float]:
    """Without a split, input tokens count as text and output tokens as image tokens."""
    if response.usage is None:
        return {}
    raw_usage = response.usage.model_dump()
    usage = numeric_usage(raw_usage)
    if OPENAI_OUTPUT_TOKENS in usage:
        usage[OUTPUT_IMAGE_TOKENS] = usage[OPENAI_OUTPUT_TOKENS]
    input_split = numeric_usage(raw_usage.get(OPENAI_INPUT_DETAILS)) or {
        OPENAI_TEXT_TOKENS: usage.get(OPENAI_INPUT_TOKENS, 0.0)
    }
    usage[INPUT_TEXT_TOKENS] = input_split.get(OPENAI_TEXT_TOKENS, 0.0)
    usage[INPUT_IMAGE_TOKENS] = input_split.get(OPENAI_IMAGE_TOKENS, 0.0)
    output_split = numeric_usage(raw_usage.get(OPENAI_OUTPUT_DETAILS))
    if output_split:
        usage[OUTPUT_IMAGE_TOKENS] = output_split.get(OPENAI_IMAGE_TOKENS, 0.0)
        usage[OUTPUT_TEXT_TOKENS] = output_split.get(OPENAI_TEXT_TOKENS, 0.0)
    return usage


def _status_message(error: openai.APIStatusError) -> str:
    """The SDK message can echo the request; only the error code reaches the agent."""
    code = _error_code(error) or "request refused"
    return f"the OpenAI engine refused the request ({code})"


def _is_billing_failure(error: openai.APIStatusError) -> bool:
    return error.status_code == PAYMENT_REQUIRED_STATUS or _error_code(error) in BILLING_ERROR_CODES


def _error_code(error: openai.APIStatusError) -> str | None:
    body = error.body if isinstance(error.body, dict) else {}
    code: str | None = body.get("code") or body.get("type")
    return code
