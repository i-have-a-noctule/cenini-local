from collections.abc import Sequence
from typing import Literal

import openai

from ..domain import (
    ConfigurationError,
    EffectiveRequest,
    ModelCapabilities,
    ProviderError,
    ProviderOutput,
)
from . import openai_batch
from .batch_ports import BatchHandle, BatchLine, BatchLineResult, BatchState
from .keys import ApiKeySupplier
from .openai_images import OpenAIImageRequest, openai_client

CREDITS_QUALITY: Literal["medium"] = "medium"


class OpenAIEngine:
    """The OpenAI image model behind Cenini credits. Quality stays at medium: the credit price
    of an image depends on its resolution only. The SDK runs on its own httpx2 stack, so it cannot
    share the pool of the other adapters (packages/core/ARCHITECTURE.md)."""

    vendor = "openai"

    def __init__(
        self,
        *,
        provider_name: str,
        api_key: ApiKeySupplier,
        model: str,
        base_url: str,
        timeout_seconds: float,
    ) -> None:
        self._provider_name = provider_name
        self._api_key = api_key
        self._model = model
        self._base_url = base_url
        self._timeout_seconds = timeout_seconds

    async def generate(
        self, request: EffectiveRequest, capabilities: ModelCapabilities
    ) -> ProviderOutput:
        image_request = OpenAIImageRequest.from_effective(
            request, capabilities, model=self._model, quality=CREDITS_QUALITY
        )
        api_key = await self._configured_key()
        async with openai_client(
            api_key, base_url=self._base_url, timeout_seconds=self._timeout_seconds
        ) as sdk:
            return await image_request.send(sdk, self._provider_name)

    async def submit_batch(self, lines: Sequence[BatchLine]) -> BatchHandle | None:
        async with await self._batch_client() as sdk:
            try:
                return await openai_batch.submit(sdk, self._model, CREDITS_QUALITY, lines)
            except openai.OpenAIError as error:
                raise self._batch_error("submit") from error

    async def poll_batch(self, handle: BatchHandle) -> BatchState:
        async with await self._batch_client() as sdk:
            try:
                return await openai_batch.poll(sdk, handle)
            except openai.OpenAIError as error:
                raise self._batch_error("poll") from error

    async def collect_batch(self, handle: BatchHandle) -> list[BatchLineResult]:
        async with await self._batch_client() as sdk:
            try:
                return await openai_batch.collect(sdk, self._model, handle)
            except openai.OpenAIError as error:
                raise self._batch_error("collect") from error

    async def cancel_batch(self, handle: BatchHandle) -> None:
        async with await self._batch_client() as sdk:
            try:
                await openai_batch.cancel(sdk, handle)
            except openai.OpenAIError as error:
                raise self._batch_error("cancel") from error

    async def _batch_client(self) -> openai.AsyncOpenAI:
        api_key = await self._configured_key()
        return openai_client(
            api_key, base_url=self._base_url, timeout_seconds=self._timeout_seconds
        )

    def _batch_error(self, step: str) -> ProviderError:
        return ProviderError(self._provider_name, f"the OpenAI batch {step} failed")

    async def _configured_key(self) -> str:
        try:
            return await self._api_key()
        except ConfigurationError as error:
            raise ProviderError(
                self._provider_name, "the OpenAI engine is not configured"
            ) from error
