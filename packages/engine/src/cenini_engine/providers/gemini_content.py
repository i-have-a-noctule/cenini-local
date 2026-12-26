"""The request and reply shapes of a Gemini image call, shared by the direct call and the batch."""

from google.genai import types

from ..domain import (
    DEFAULT_IMAGE_MEDIA_TYPE,
    INPUT_IMAGE_TOKENS,
    INPUT_TEXT_TOKENS,
    OUTPUT_IMAGE_TOKENS,
    OUTPUT_TEXT_TOKENS,
    EffectiveRequest,
    InputImage,
    ProviderError,
    ProviderImage,
)
from .reference_images import reference_bytes
from .usage import numeric_usage, tokens_by_modality

IMAGE_MODALITY = "IMAGE"
TEXT_MODALITY = "TEXT"
GEMINI_PROMPT_DETAILS = "prompt_tokens_details"
GEMINI_OUTPUT_DETAILS = "candidates_tokens_details"
GEMINI_PROMPT_TOKENS = "prompt_token_count"
GEMINI_OUTPUT_TOKENS = "candidates_token_count"
GEMINI_THINKING_TOKENS = "thoughts_token_count"
REFUSED_FINISH_REASONS = frozenset(
    {
        types.FinishReason.SAFETY,
        types.FinishReason.IMAGE_SAFETY,
        types.FinishReason.IMAGE_PROHIBITED_CONTENT,
        types.FinishReason.PROHIBITED_CONTENT,
        types.FinishReason.BLOCKLIST,
    }
)


def response_usage(response: types.GenerateContentResponse) -> dict[str, float]:
    """Thinking tokens bill at the text output rate, and so do output tokens the modality split
    leaves out: Gemini itemizes only the image tokens of an image reply. Without any split,
    prompt tokens count as text and output tokens as image tokens. No usage stays unpriced."""
    if response.usage_metadata is None:
        return {}
    metadata = response.usage_metadata.model_dump(mode="json")
    usage = numeric_usage(metadata)
    prompt_split = tokens_by_modality(metadata.get(GEMINI_PROMPT_DETAILS)) or {
        TEXT_MODALITY: usage.get(GEMINI_PROMPT_TOKENS, 0.0)
    }
    output_split = tokens_by_modality(metadata.get(GEMINI_OUTPUT_DETAILS)) or {
        IMAGE_MODALITY: usage.get(GEMINI_OUTPUT_TOKENS, 0.0)
    }
    output_tokens = usage.get(GEMINI_OUTPUT_TOKENS, 0.0)
    unitemized_output_tokens = max(0.0, output_tokens - sum(output_split.values()))
    usage[INPUT_TEXT_TOKENS] = prompt_split.get(TEXT_MODALITY, 0.0)
    usage[INPUT_IMAGE_TOKENS] = prompt_split.get(IMAGE_MODALITY, 0.0)
    usage[OUTPUT_IMAGE_TOKENS] = output_split.get(IMAGE_MODALITY, 0.0)
    usage[OUTPUT_TEXT_TOKENS] = (
        output_split.get(TEXT_MODALITY, 0.0)
        + unitemized_output_tokens
        + usage.get(GEMINI_THINKING_TOKENS, 0.0)
    )
    return usage


def generation_config(request: EffectiveRequest) -> types.GenerateContentConfig:
    size_plan = request.size_plan
    aspect_ratio = size_plan.aspect_ratio if size_plan else request.aspect_ratio
    tier = size_plan.tier if size_plan else request.resolution
    return types.GenerateContentConfig(
        response_modalities=[IMAGE_MODALITY],
        image_config=types.ImageConfig(aspect_ratio=str(aspect_ratio), image_size=str(tier)),
    )


def reference_parts(images: tuple[InputImage, ...]) -> list[types.Part]:
    return [
        types.Part.from_bytes(data=reference_bytes(input_image), mime_type=input_image.media_type)
        for input_image in images
    ]


def response_images(
    response: types.GenerateContentResponse, provider_name: str
) -> tuple[ProviderImage, ...]:
    candidate = response.candidates[0] if response.candidates else None
    if candidate is None:
        raise ProviderError(provider_name, "the Gemini engine returned no candidate")
    if candidate.finish_reason in REFUSED_FINISH_REASONS:
        raise ProviderError(
            provider_name,
            f"the Gemini engine refused the prompt ({candidate.finish_reason.name})",
        )
    parts = candidate.content.parts if candidate.content and candidate.content.parts else []
    return tuple(
        ProviderImage(
            data=part.inline_data.data,
            media_type=part.inline_data.mime_type or DEFAULT_IMAGE_MEDIA_TYPE,
        )
        for part in parts
        if part.inline_data is not None and part.inline_data.data
    )
