import base64
import json
import threading
from collections.abc import Iterator
from http.server import BaseHTTPRequestHandler, HTTPServer
from typing import Any, ClassVar

import pytest

from cenini_engine.domain import (
    AspectRatio,
    EffectiveRequest,
    GenerationRequest,
    ProviderError,
    Quality,
    QualityPlan,
    Resolution,
    SizePlan,
)
from cenini_engine.domain.catalog import load_catalog
from cenini_engine.pipeline.cost_estimator import estimate_cost
from cenini_engine.providers.openai import OpenAIImageProvider

PNG_BYTES = b"\x89PNG\r\n\x1a\nfake"
OUTPUT_TOKENS = 1056
PRICE_PER_OUTPUT_TOKEN_USD = 30 / 1_000_000
TIMEOUT_SECONDS = 5.0


class _ImagesStub(BaseHTTPRequestHandler):
    received: ClassVar[list[dict[str, Any]]] = []

    def do_POST(self) -> None:
        body = self.rfile.read(int(self.headers["Content-Length"]))
        _ImagesStub.received.append({"path": self.path, "body": json.loads(body)})
        reply = json.dumps(
            {
                "created": 0,
                "output_format": "png",
                "data": [{"b64_json": base64.b64encode(PNG_BYTES).decode()}],
                "usage": {
                    "input_tokens": 50,
                    "output_tokens": OUTPUT_TOKENS,
                    "total_tokens": 50 + OUTPUT_TOKENS,
                    "input_tokens_details": {"image_tokens": 0, "text_tokens": 50},
                },
            }
        ).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(reply)))
        self.end_headers()
        self.wfile.write(reply)

    def log_message(self, format: str, *args: object) -> None:
        return


@pytest.fixture
def images_api() -> Iterator[str]:
    _ImagesStub.received = []
    server = HTTPServer(("127.0.0.1", 0), _ImagesStub)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    yield f"http://127.0.0.1:{server.server_port}/v1"
    server.shutdown()


def high_quality_request() -> EffectiveRequest:
    return EffectiveRequest(
        base=GenerationRequest(scene="a fox"),
        model="gpt-image-2.5-flare",
        prompt="a fox",
        aspect_ratio=AspectRatio("1:1"),
        resolution=Resolution("1K"),
        quality=Quality.HIGH,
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
        quality_plan=QualityPlan(quality=Quality.HIGH),
    )


async def test_a_generation_on_the_users_key_returns_the_image_at_the_asked_quality(
    images_api: str,
) -> None:
    capabilities = load_catalog().get("openai", "gpt-image-2.5-flare")
    provider = OpenAIImageProvider(
        None, "sk-user", timeout_seconds=TIMEOUT_SECONDS, base_url=images_api
    )

    output = await provider.generate(high_quality_request(), capabilities)

    assert [image.data for image in output.images] == [PNG_BYTES]
    sent = _ImagesStub.received[0]
    assert sent["path"] == "/v1/images/generations"
    assert (sent["body"]["quality"], sent["body"]["size"]) == ("high", "1024x1024")


def test_a_provider_without_a_key_is_refused() -> None:
    with pytest.raises(ProviderError, match="api key not configured"):
        OpenAIImageProvider(None, None, timeout_seconds=TIMEOUT_SECONDS)


async def test_the_cost_of_a_generation_comes_from_its_image_tokens(images_api: str) -> None:
    capabilities = load_catalog().get("openai", "gpt-image-2.5-flare")
    provider = OpenAIImageProvider(
        None, "sk-user", timeout_seconds=TIMEOUT_SECONDS, base_url=images_api
    )
    request = high_quality_request()

    output = await provider.generate(request, capabilities)

    cost, cost_kind = estimate_cost(capabilities, [output], request)
    assert cost == pytest.approx(OUTPUT_TOKENS * PRICE_PER_OUTPUT_TOKEN_USD)
    assert cost_kind == "estimated"
