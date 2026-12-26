import json
import threading
from collections.abc import AsyncIterator, Iterator
from http.server import BaseHTTPRequestHandler, HTTPServer
from typing import ClassVar, Protocol

import httpx
import pytest

from cenini_engine.domain import (
    AspectRatio,
    EffectiveRequest,
    GenerationRequest,
    ModelCapabilities,
    ProviderError,
    ProviderOutput,
    Quality,
    QualityPlan,
    Resolution,
    SizePlan,
)
from cenini_engine.domain.catalog import load_catalog
from cenini_engine.pipeline.runner import ProviderRunner
from cenini_engine.providers.gemini_engine import GeminiEngine
from cenini_engine.providers.openai_engine import OpenAIEngine
from cenini_engine.providers.openrouter import OpenRouterImageProvider

TIMEOUT_SECONDS = 5.0
PROVIDER_NAME = "cenini"
RETRY_ATTEMPTS = 3

OPENAI_INSUFFICIENT_QUOTA: dict[str, object] = {
    "error": {
        "message": "You exceeded your current quota, please check your plan and billing details.",
        "type": "insufficient_quota",
        "code": "insufficient_quota",
    }
}
OPENAI_RATE_LIMIT: dict[str, object] = {
    "error": {
        "message": "Rate limit reached for requests per minute.",
        "type": "requests",
        "code": "rate_limit_exceeded",
    }
}
GEMINI_BILLING_DISABLED: dict[str, object] = {
    "error": {
        "code": 403,
        "message": "This API method requires billing to be enabled.",
        "status": "PERMISSION_DENIED",
    }
}
GEMINI_CREDITS_DEPLETED: dict[str, object] = {
    "error": {
        "code": 429,
        "message": "Your prepayment credits are depleted. Add credits to continue.",
        "status": "RESOURCE_EXHAUSTED",
    }
}
GEMINI_RATE_LIMIT: dict[str, object] = {
    "error": {
        "code": 429,
        "message": (
            "You exceeded your current quota, please check your plan and billing details. "
            "For more information on this error, head to: "
            "https://ai.google.dev/gemini-api/docs/rate-limits."
        ),
        "status": "RESOURCE_EXHAUSTED",
    }
}
OPENROUTER_KEY_LIMIT: dict[str, object] = {
    "error": {
        "message": "Insufficient credits.",
        "code": 402,
        "metadata": {"limit_source": "openrouter_key_limit"},
    }
}


class _RefusingApi(BaseHTTPRequestHandler):
    status: ClassVar[int] = 500
    body: ClassVar[dict[str, object]] = {}

    def do_POST(self) -> None:
        self.rfile.read(int(self.headers["Content-Length"]))
        reply = json.dumps(_RefusingApi.body).encode()
        self.send_response(_RefusingApi.status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(reply)))
        self.end_headers()
        self.wfile.write(reply)

    def log_message(self, format: str, *args: object) -> None:
        return


class _BillingRefusalProvider:
    name = PROVIDER_NAME

    def __init__(self) -> None:
        self.calls = 0

    async def generate(
        self, request: EffectiveRequest, capabilities: ModelCapabilities
    ) -> ProviderOutput:
        self.calls += 1
        raise ProviderError(self.name, "no credit", status=429, billing=True)


@pytest.fixture
def refusing_api() -> Iterator[str]:
    server = HTTPServer(("127.0.0.1", 0), _RefusingApi)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    yield f"http://127.0.0.1:{server.server_port}"
    server.shutdown()


@pytest.fixture
async def http_client() -> AsyncIterator[httpx.AsyncClient]:
    async with httpx.AsyncClient() as client:
        yield client


def refuse_with(status: int, body: dict[str, object]) -> None:
    _RefusingApi.status = status
    _RefusingApi.body = body


async def platform_key() -> str:
    return "sk-platform"


def capabilities() -> ModelCapabilities:
    return load_catalog().get("openai", "gpt-image-2.5-flare")


def one_image_request() -> EffectiveRequest:
    return EffectiveRequest(
        base=GenerationRequest(scene="a fox"),
        model="gpt-image-2.5-flare",
        prompt="a fox",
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


class _ImageGeneration(Protocol):
    async def generate(
        self, request: EffectiveRequest, capabilities: ModelCapabilities
    ) -> ProviderOutput: ...


async def refusal_of(generation: _ImageGeneration) -> ProviderError:
    with pytest.raises(ProviderError) as refusal:
        await generation.generate(one_image_request(), capabilities())
    return refusal.value


def openai_engine(base_url: str) -> OpenAIEngine:
    return OpenAIEngine(
        provider_name=PROVIDER_NAME,
        api_key=platform_key,
        model="gpt-image-2.5-flare",
        base_url=f"{base_url}/v1",
        timeout_seconds=TIMEOUT_SECONDS,
    )


def gemini_engine(client: httpx.AsyncClient, base_url: str) -> GeminiEngine:
    return GeminiEngine(
        client,
        provider_name=PROVIDER_NAME,
        api_key=platform_key,
        model="gemini-nano-banana-2.1",
        base_url=base_url,
        timeout_seconds=TIMEOUT_SECONDS,
    )


@pytest.mark.parametrize(
    ("status", "body", "is_billing"),
    [
        (429, OPENAI_INSUFFICIENT_QUOTA, True),
        (402, {"error": {"message": "Payment required"}}, True),
        (429, OPENAI_RATE_LIMIT, False),
    ],
)
async def test_the_openai_engine_marks_only_an_account_without_credit_as_billing(
    refusing_api: str, status: int, body: dict[str, object], is_billing: bool
) -> None:
    refuse_with(status, body)

    refusal = await refusal_of(openai_engine(refusing_api))

    assert (refusal.status, refusal.billing) == (status, is_billing)


@pytest.mark.parametrize(
    ("status", "body", "is_billing"),
    [
        (403, GEMINI_BILLING_DISABLED, True),
        (429, GEMINI_CREDITS_DEPLETED, True),
        (429, GEMINI_RATE_LIMIT, False),
    ],
)
async def test_the_gemini_engine_marks_billing_but_not_its_rate_limit(
    refusing_api: str,
    http_client: httpx.AsyncClient,
    status: int,
    body: dict[str, object],
    is_billing: bool,
) -> None:
    refuse_with(status, body)

    refusal = await refusal_of(gemini_engine(http_client, refusing_api))

    assert refusal.billing is is_billing


async def test_an_openrouter_payment_refusal_is_a_billing_failure(
    refusing_api: str, http_client: httpx.AsyncClient
) -> None:
    refuse_with(402, OPENROUTER_KEY_LIMIT)
    provider = OpenRouterImageProvider(
        http_client, "sk-or", timeout_seconds=TIMEOUT_SECONDS, base_url=refusing_api
    )

    refusal = await refusal_of(provider)

    assert refusal.billing


async def test_the_runner_calls_the_provider_once_when_the_account_has_no_credit() -> None:
    provider = _BillingRefusalProvider()
    runner = ProviderRunner(
        max_concurrency=1,
        retry_max_attempts=RETRY_ATTEMPTS,
        breaker_threshold=RETRY_ATTEMPTS + 1,
        breaker_reset_seconds=TIMEOUT_SECONDS,
    )

    outputs, failed_calls = await runner.run(provider, one_image_request(), capabilities())

    assert (outputs, provider.calls) == ([], 1)
    assert isinstance(failed_calls[0][1], ProviderError)
