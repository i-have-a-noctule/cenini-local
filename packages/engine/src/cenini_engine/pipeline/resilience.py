import asyncio
import time
from collections.abc import Awaitable, Callable

import httpx
import tenacity

from ..domain import CircuitOpenError, ProviderError, ProviderTimeout, ValidationError

TRANSIENT_HTTP_STATUSES = frozenset({429, 500, 502, 503, 504})


def is_transient_provider_failure(error: BaseException) -> bool:
    is_transient_status = (
        isinstance(error, ProviderError)
        and error.status in TRANSIENT_HTTP_STATUSES
        and not error.billing
    )
    is_transport_error = isinstance(error, (ProviderTimeout, httpx.TransportError))
    return is_transient_status or is_transport_error


def transient_retry(max_attempts: int) -> tenacity.AsyncRetrying:
    return tenacity.AsyncRetrying(
        retry=tenacity.retry_if_exception(is_transient_provider_failure),
        wait=tenacity.wait_exponential(multiplier=1, min=1, max=10),
        stop=tenacity.stop_after_attempt(max_attempts),
        reraise=True,
    )


class AsyncCircuitBreaker:
    """closed -> open after `failure_threshold` consecutive failures -> half-open after `reset_seconds`."""

    def __init__(self, provider_name: str, failure_threshold: int, reset_seconds: float) -> None:
        self._provider_name = provider_name
        self._failure_threshold = failure_threshold
        self._reset_seconds = reset_seconds
        self._state = "closed"
        self._consecutive_failures = 0
        self._opened_at = 0.0
        self._probe_active = False
        self._lock = asyncio.Lock()

    async def call[**P, T](
        self, operation: Callable[P, Awaitable[T]], /, *args: P.args, **kwargs: P.kwargs
    ) -> T:
        await self._before_call()
        try:
            outcome = await operation(*args, **kwargs)
        except BaseException as error:
            await self._record_failure(error)
            raise
        await self._record_success()
        return outcome

    async def _before_call(self) -> None:
        async with self._lock:
            if self._state == "closed":
                return
            if self._state == "half-open":
                if self._probe_active:
                    raise self._open_error(probe_pending=True)
                self._probe_active = True
                return
            cooldown_remaining = self._reset_seconds - (time.monotonic() - self._opened_at)
            if cooldown_remaining > 0:
                raise self._open_error(cooldown_remaining=cooldown_remaining)
            self._state = "half-open"
            self._probe_active = True

    async def _record_failure(self, error: BaseException) -> None:
        async with self._lock:
            self._probe_active = False
            is_not_an_outage = isinstance(error, ValidationError) or (
                isinstance(error, ProviderError) and error.billing
            )
            if is_not_an_outage:
                return
            self._consecutive_failures += 1
            reached_threshold = self._consecutive_failures >= self._failure_threshold
            if self._state == "half-open" or reached_threshold:
                self._state = "open"
                self._opened_at = time.monotonic()

    async def _record_success(self) -> None:
        async with self._lock:
            self._probe_active = False
            self._state = "closed"
            self._consecutive_failures = 0

    def _open_error(
        self, *, cooldown_remaining: float = 0.0, probe_pending: bool = False
    ) -> CircuitOpenError:
        if probe_pending:
            detail = "half-open probe in flight; try again shortly"
        else:
            detail = f"cooldown {cooldown_remaining:.0f}s remaining"
        return CircuitOpenError(self._provider_name, detail)
