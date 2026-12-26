import base64

import httpx

from cenini_engine.domain import (
    AspectRatio,
    EffectiveRequest,
    GenerationRequest,
    InputImage,
    Quality,
    Resolution,
)
from cenini_engine.domain.catalog import load_catalog
from cenini_engine.providers.batch_ports import BatchLine
from cenini_engine.providers.gemini_engine import GeminiEngine

ENGINE_MODEL = "gemini-nano-banana-2.1"
UNREACHABLE_GEMINI = "http://127.0.0.1:9"
REFERENCE_BYTES_EACH = 4 * 1024 * 1024
TIMEOUT_SECONDS = 5.0


async def platform_key() -> str:
    return "gemini-platform-key"


def line_with_a_large_reference(key: str) -> BatchLine:
    reference = InputImage(b64=base64.b64encode(bytes(REFERENCE_BYTES_EACH)).decode())
    request = EffectiveRequest(
        base=GenerationRequest(scene="a fox"),
        model="cenini-gemini",
        prompt="a fox",
        aspect_ratio=AspectRatio("1:1"),
        resolution=Resolution("1K"),
        quality=Quality.MEDIUM,
        transparency=False,
        native_format=None,
        output_format=None,
        call_count=1,
        images_per_call=1,
        input_images=(reference,),
        engine_model=ENGINE_MODEL,
    )
    return BatchLine(key, request, load_catalog().get("google", ENGINE_MODEL))


async def test_a_group_above_the_inline_limit_runs_one_by_one_without_a_batch() -> None:
    lines = [line_with_a_large_reference(f"job-{position}") for position in range(6)]

    async with httpx.AsyncClient() as client:
        engine = GeminiEngine(
            client,
            provider_name="cenini",
            api_key=platform_key,
            model=ENGINE_MODEL,
            base_url=UNREACHABLE_GEMINI,
            timeout_seconds=TIMEOUT_SECONDS,
        )
        handle = await engine.submit_batch(lines)

    assert handle is None
