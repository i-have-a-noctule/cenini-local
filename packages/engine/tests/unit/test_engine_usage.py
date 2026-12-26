import base64
import json
import threading
from collections.abc import Iterator
from http.server import BaseHTTPRequestHandler, HTTPServer
from typing import Any, ClassVar

import httpx
import pytest

from cenini_engine.domain import (
    INPUT_IMAGE_TOKENS,
    INPUT_TEXT_TOKENS,
    OUTPUT_IMAGE_TOKENS,
    OUTPUT_TEXT_TOKENS,
    AspectRatio,
    EffectiveRequest,
    GenerationRequest,
    Quality,
    QualityPlan,
    Resolution,
    SizePlan,
)
from cenini_engine.domain.catalog import load_catalog
from cenini_engine.providers.gemini_engine import GeminiEngine
from cenini_engine.providers.openai_engine import OpenAIEngine

PNG_BYTES = b"\x89PNG\r\n\x1a\nfake"
TIMEOUT_SECONDS = 5.0
OPENAI_MODEL = "gpt-image-2.5-flare"
GEMINI_MODEL = "gemini-nano-banana-2.1"
GEMINI_IMAGE_TOKENS_AT_1K = 1120


class _StubApi(BaseHTTPRequestHandler):
    reply: ClassVar[dict[str, Any]] = {}

    def do_POST(self) -> None:
        self.rfile.read(int(self.headers["Content-Length"]))
        body = json.dumps(_StubApi.reply).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, format: str, *args: object) -> None:
        return


@pytest.fixture
def stub_api() -> Iterator[str]:
    server = HTTPServer(("127.0.0.1", 0), _StubApi)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{server.server_port}"
    server.shutdown()


async def _platform_key() -> str:
    return "platform-key"


def _request_at_1k(model: str) -> EffectiveRequest:
    return EffectiveRequest(
        base=GenerationRequest(scene="a dot"),
        model=model,
        prompt="a dot",
        aspect_ratio=AspectRatio("1:1"),
        resolution=Resolution("1K"),
        quality=Quality.MEDIUM,
        transparency=False,
        native_format=None,
        output_format=None,
        call_count=1,
        images_per_call=1,
        input_images=(),
        size_plan=SizePlan(
            aspect_ratio=AspectRatio("1:1"),
            tier=Resolution("1K"),
            width=1024,
            height=1024,
            native_tier=False,
        ),
        quality_plan=QualityPlan(quality=Quality.MEDIUM),
    )


def _openai_reply(usage: dict[str, Any] | None) -> dict[str, Any]:
    reply: dict[str, Any] = {
        "created": 0,
        "output_format": "png",
        "data": [{"b64_json": base64.b64encode(PNG_BYTES).decode()}],
    }
    return reply if usage is None else {**reply, "usage": usage}


def _gemini_reply(usage_metadata: dict[str, Any] | None) -> dict[str, Any]:
    reply: dict[str, Any] = {
        "candidates": [
            {
                "content": {
                    "parts": [
                        {
                            "inlineData": {
                                "mimeType": "image/png",
                                "data": base64.b64encode(PNG_BYTES).decode(),
                            }
                        }
                    ]
                },
                "finishReason": "STOP",
            }
        ],
    }
    return reply if usage_metadata is None else {**reply, "usageMetadata": usage_metadata}


async def _openai_usage(stub_api: str, usage: dict[str, Any] | None) -> dict[str, float]:
    _StubApi.reply = _openai_reply(usage)
    engine = OpenAIEngine(
        provider_name="cenini",
        api_key=_platform_key,
        model=OPENAI_MODEL,
        base_url=f"{stub_api}/v1",
        timeout_seconds=TIMEOUT_SECONDS,
    )
    capabilities = load_catalog().get("openai", OPENAI_MODEL)
    output = await engine.generate(_request_at_1k(OPENAI_MODEL), capabilities)
    return dict(output.usage or {})


async def _gemini_usage(stub_api: str, usage_metadata: dict[str, Any] | None) -> dict[str, float]:
    _StubApi.reply = _gemini_reply(usage_metadata)
    async with httpx.AsyncClient() as client:
        engine = GeminiEngine(
            client,
            provider_name="cenini",
            api_key=_platform_key,
            model=GEMINI_MODEL,
            base_url=stub_api,
            timeout_seconds=TIMEOUT_SECONDS,
        )
        capabilities = load_catalog().get("google", GEMINI_MODEL)
        output = await engine.generate(_request_at_1k(GEMINI_MODEL), capabilities)
    return dict(output.usage or {})


async def _openai_usage_without_block(stub_api: str) -> dict[str, float]:
    return await _openai_usage(stub_api, None)


async def _gemini_usage_without_block(stub_api: str) -> dict[str, float]:
    return await _gemini_usage(stub_api, None)


USAGE_WITHOUT_BLOCK = {"openai": _openai_usage_without_block, "gemini": _gemini_usage_without_block}


async def test_an_openai_call_keeps_its_input_split_by_text_and_image(stub_api: str) -> None:
    usage = await _openai_usage(
        stub_api,
        {
            "input_tokens": 90,
            "output_tokens": 1056,
            "total_tokens": 1146,
            "input_tokens_details": {"text_tokens": 25, "image_tokens": 65},
        },
    )

    assert (usage[INPUT_TEXT_TOKENS], usage[INPUT_IMAGE_TOKENS]) == (25.0, 65.0)
    assert usage[OUTPUT_IMAGE_TOKENS] == 1056.0


async def test_an_openai_output_split_counts_only_its_image_tokens_as_image(
    stub_api: str,
) -> None:
    usage = await _openai_usage(
        stub_api,
        {
            "input_tokens": 25,
            "output_tokens": 1100,
            "total_tokens": 1125,
            "input_tokens_details": {"text_tokens": 25, "image_tokens": 0},
            "output_tokens_details": {"text_tokens": 44, "image_tokens": 1056},
        },
    )

    assert (usage[OUTPUT_IMAGE_TOKENS], usage[OUTPUT_TEXT_TOKENS]) == (1056.0, 44.0)


async def test_an_openai_call_without_an_input_split_counts_its_input_as_text(
    stub_api: str,
) -> None:
    usage = await _openai_usage(
        stub_api, {"input_tokens": 20, "output_tokens": 1056, "total_tokens": 1076}
    )

    assert (usage[INPUT_TEXT_TOKENS], usage[INPUT_IMAGE_TOKENS]) == (20.0, 0.0)


async def test_a_gemini_call_splits_its_output_and_bills_thinking_as_text(stub_api: str) -> None:
    usage = await _gemini_usage(
        stub_api,
        {
            "promptTokenCount": 12,
            "candidatesTokenCount": GEMINI_IMAGE_TOKENS_AT_1K + 8,
            "thoughtsTokenCount": 40,
            "totalTokenCount": 12 + GEMINI_IMAGE_TOKENS_AT_1K + 8 + 40,
            "promptTokensDetails": [{"modality": "TEXT", "tokenCount": 12}],
            "candidatesTokensDetails": [
                {"modality": "IMAGE", "tokenCount": GEMINI_IMAGE_TOKENS_AT_1K},
                {"modality": "TEXT", "tokenCount": 8},
            ],
        },
    )

    assert usage[INPUT_TEXT_TOKENS] == 12.0
    assert usage[OUTPUT_IMAGE_TOKENS] == float(GEMINI_IMAGE_TOKENS_AT_1K)
    assert usage[OUTPUT_TEXT_TOKENS] == 48.0


async def test_gemini_output_tokens_left_out_of_the_split_bill_as_text(stub_api: str) -> None:
    usage = await _gemini_usage(
        stub_api,
        {
            "promptTokenCount": 16,
            "candidatesTokenCount": 1342,
            "thoughtsTokenCount": 658,
            "totalTokenCount": 2016,
            "promptTokensDetails": [{"modality": "TEXT", "tokenCount": 16}],
            "candidatesTokensDetails": [{"modality": "IMAGE", "tokenCount": 1120}],
        },
    )

    assert (usage[OUTPUT_IMAGE_TOKENS], usage[OUTPUT_TEXT_TOKENS]) == (1120.0, 222.0 + 658.0)


async def test_a_gemini_call_without_a_prompt_split_counts_its_prompt_as_text(
    stub_api: str,
) -> None:
    usage = await _gemini_usage(
        stub_api,
        {
            "promptTokenCount": 12,
            "candidatesTokenCount": GEMINI_IMAGE_TOKENS_AT_1K,
            "totalTokenCount": 12 + GEMINI_IMAGE_TOKENS_AT_1K,
        },
    )

    assert usage[INPUT_TEXT_TOKENS] == 12.0


@pytest.mark.parametrize("vendor", ["openai", "gemini"])
async def test_a_reply_without_usage_reports_no_usage(stub_api: str, vendor: str) -> None:
    usage = await USAGE_WITHOUT_BLOCK[vendor](stub_api)

    assert usage == {}


async def test_a_gemini_call_without_a_modality_split_counts_its_output_as_image(
    stub_api: str,
) -> None:
    usage = await _gemini_usage(
        stub_api,
        {
            "promptTokenCount": 12,
            "candidatesTokenCount": GEMINI_IMAGE_TOKENS_AT_1K,
            "totalTokenCount": 12 + GEMINI_IMAGE_TOKENS_AT_1K,
        },
    )

    assert usage[OUTPUT_IMAGE_TOKENS] == float(GEMINI_IMAGE_TOKENS_AT_1K)
