import asyncio
from collections.abc import Collection
from dataclasses import replace

from ..domain import EffectiveRequest, ModelCapabilities, ProviderError, ProviderOutput
from ..providers.ports import AsyncImageProvider
from .resilience import AsyncCircuitBreaker, transient_retry

NO_IMAGES_MESSAGE = "the provider returned no images"

type FailedCall = tuple[int, BaseException]


class ProviderRunner:
    """Calls one provider: fans a request out into its calls, retries transient errors and
    trips a circuit breaker per provider, or per model for the providers listed in
    model_breaker_providers (one provider that routes each model to its own vendor)."""

    def __init__(
        self,
        *,
        max_concurrency: int,
        retry_max_attempts: int,
        breaker_threshold: int,
        breaker_reset_seconds: float,
        model_breaker_providers: Collection[str] = (),
    ) -> None:
        self._call_slots = asyncio.Semaphore(max_concurrency)
        self._retry_max_attempts = retry_max_attempts
        self._breaker_threshold = breaker_threshold
        self._breaker_reset_seconds = breaker_reset_seconds
        self._model_breaker_providers = frozenset(model_breaker_providers)
        self._breakers: dict[tuple[str, str | None], AsyncCircuitBreaker] = {}

    async def run(
        self,
        provider: AsyncImageProvider,
        effective: EffectiveRequest,
        capabilities: ModelCapabilities,
    ) -> tuple[list[ProviderOutput], list[FailedCall]]:
        """Every call runs even when one fails; failed calls carry their 1-based number."""
        if effective.call_count == 1:
            generation_calls = [effective]
        else:
            generation_calls = [
                replace(effective, images_per_call=1) for _ in range(effective.call_count)
            ]
        outcomes = await asyncio.gather(
            *(
                self._single_call(provider, generation_call, capabilities)
                for generation_call in generation_calls
            ),
            return_exceptions=True,
        )
        outputs = [outcome for outcome in outcomes if not isinstance(outcome, BaseException)]
        failed_calls = [
            (call_number, outcome)
            for call_number, outcome in enumerate(outcomes, start=1)
            if isinstance(outcome, BaseException)
        ]
        return outputs, failed_calls

    async def _single_call(
        self,
        provider: AsyncImageProvider,
        effective: EffectiveRequest,
        capabilities: ModelCapabilities,
    ) -> ProviderOutput:
        async with self._call_slots:
            breaker = self._breaker_for(provider.name, effective.model)
            return await breaker.call(self._retry_generate, provider, effective, capabilities)

    async def _retry_generate(
        self,
        provider: AsyncImageProvider,
        effective: EffectiveRequest,
        capabilities: ModelCapabilities,
    ) -> ProviderOutput:
        retrying = transient_retry(self._retry_max_attempts)
        output: ProviderOutput = await retrying(provider.generate, effective, capabilities)
        if not output.images:
            raise ProviderError(provider.name, NO_IMAGES_MESSAGE)
        return output

    def _breaker_for(self, provider_name: str, model: str) -> AsyncCircuitBreaker:
        breaker_model = model if provider_name in self._model_breaker_providers else None
        breaker_key = (provider_name, breaker_model)
        if breaker_key not in self._breakers:
            self._breakers[breaker_key] = AsyncCircuitBreaker(
                provider_name, self._breaker_threshold, self._breaker_reset_seconds
            )
        return self._breakers[breaker_key]
