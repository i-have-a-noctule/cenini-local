from collections.abc import Sequence

import httpx
from google import genai
from google.genai import errors, types

from ..domain import (
    ConfigurationError,
    EffectiveRequest,
    ModelCapabilities,
    ProviderError,
    ProviderOutput,
    ProviderTimeout,
)
from . import gemini_batch
from .batch_ports import BatchHandle, BatchLine, BatchLineResult, BatchState
from .gemini_content import (
    generation_config,
    reference_parts,
    response_images,
    response_usage,
)
from .keys import ApiKeySupplier

PERMISSION_DENIED_STATUS = 403
TOO_MANY_REQUESTS_STATUS = 429
BILLING_DISABLED_TERM = "billing"
CREDITS_DEPLETED_TERM = "credit"

MILLISECONDS_PER_SECOND = 1000


class GeminiEngine:
    """The Gemini image model behind Cenini credits, on the google-genai SDK."""

    vendor = "gemini"

    def __init__(
        self,
        client: httpx.AsyncClient,
        *,
        provider_name: str,
        api_key: ApiKeySupplier,
        model: str,
        base_url: str,
        timeout_seconds: float,
    ) -> None:
        self._http_client = client
        self._provider_name = provider_name
        self._api_key = api_key
        self._model = model
        self._base_url = base_url
        self._timeout_ms = int(timeout_seconds * MILLISECONDS_PER_SECOND)
        self._sdk: genai.Client | None = None

    async def generate(
        self, request: EffectiveRequest, capabilities: ModelCapabilities
    ) -> ProviderOutput:
        sdk = await self._client()
        contents: list[types.PartUnionDict] = [
            request.prompt,
            *reference_parts(request.input_images[: capabilities.max_reference_images]),
        ]
        try:
            response = await sdk.aio.models.generate_content(
                model=self._model, contents=contents, config=generation_config(request)
            )
        except httpx.TimeoutException as error:
            raise ProviderTimeout(self._provider_name, "the Gemini engine timed out") from error
        except httpx.TransportError as error:
            raise ProviderTimeout(
                self._provider_name, "the Gemini engine is unreachable"
            ) from error
        except errors.APIError as error:
            raise ProviderError(
                self._provider_name,
                f"the Gemini engine refused the request ({error.status or 'error'})",
                status=error.code,
                billing=_is_billing_failure(error),
            ) from error
        return ProviderOutput(
            images=response_images(response, self._provider_name),
            model=self._model,
            usage=response_usage(response),
        )

    async def submit_batch(self, lines: Sequence[BatchLine]) -> BatchHandle | None:
        sdk = await self._client()
        try:
            return await gemini_batch.submit(sdk, self._model, self._provider_name, lines)
        except (errors.APIError, httpx.HTTPError) as error:
            raise self._batch_error("submit") from error

    async def poll_batch(self, handle: BatchHandle) -> BatchState:
        sdk = await self._client()
        try:
            return await gemini_batch.poll(sdk, handle)
        except (errors.APIError, httpx.HTTPError) as error:
            raise self._batch_error("poll") from error

    async def collect_batch(self, handle: BatchHandle) -> list[BatchLineResult]:
        sdk = await self._client()
        try:
            return await gemini_batch.collect(sdk, self._model, self._provider_name, handle)
        except (errors.APIError, httpx.HTTPError) as error:
            raise self._batch_error("collect") from error

    async def cancel_batch(self, handle: BatchHandle) -> None:
        sdk = await self._client()
        try:
            await gemini_batch.cancel(sdk, handle)
        except (errors.APIError, httpx.HTTPError) as error:
            raise self._batch_error("cancel") from error

    def _batch_error(self, step: str) -> ProviderError:
        return ProviderError(self._provider_name, f"the Gemini batch {step} failed")

    async def _client(self) -> genai.Client:
        if self._sdk is not None:
            return self._sdk
        try:
            api_key = await self._api_key()
        except ConfigurationError as error:
            raise ProviderError(
                self._provider_name, "the Gemini engine is not configured"
            ) from error
        self._sdk = genai.Client(
            api_key=api_key,
            http_options=types.HttpOptions(
                base_url=self._base_url,
                timeout=self._timeout_ms,
                httpx_async_client=self._http_client,
            ),
        )
        return self._sdk


def _is_billing_failure(error: errors.APIError) -> bool:
    """A plain 429 is also the rate limit, and its message names the "billing details" page: only
    a 429 that names the prepaid credits is a billing failure."""
    message = (error.message or "").lower()
    is_billing_disabled = (
        error.code == PERMISSION_DENIED_STATUS and BILLING_DISABLED_TERM in message
    )
    is_credit_depleted = error.code == TOO_MANY_REQUESTS_STATUS and CREDITS_DEPLETED_TERM in message
    return is_billing_disabled or is_credit_depleted
