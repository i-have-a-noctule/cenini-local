import asyncio
from collections.abc import Awaitable, Callable

import pytest

from cenini_engine.domain import CircuitOpenError, ValidationError
from cenini_engine.pipeline.resilience import AsyncCircuitBreaker

LONG_COOLDOWN_SECONDS = 60.0
NO_COOLDOWN_SECONDS = 0.0
SLOW_PROBE_SECONDS = 1
REPEATED_MISTAKES = 5


async def failing_operation() -> None:
    raise RuntimeError("provider down")


async def succeeding_operation() -> str:
    return "ok"


async def invalid_request() -> None:
    raise ValidationError("client mistake")


async def fail_repeatedly(
    breaker: AsyncCircuitBreaker,
    operation: Callable[[], Awaitable[None]],
    error_type: type[Exception],
    attempts: int,
) -> None:
    for _ in range(attempts):
        with pytest.raises(error_type):
            await breaker.call(operation)


async def open_breaker(failure_threshold: int, reset_seconds: float) -> AsyncCircuitBreaker:
    breaker = AsyncCircuitBreaker(
        "probe", failure_threshold=failure_threshold, reset_seconds=reset_seconds
    )
    await fail_repeatedly(breaker, failing_operation, RuntimeError, failure_threshold)
    return breaker


async def test_an_open_breaker_refuses_calls() -> None:
    breaker = await open_breaker(failure_threshold=2, reset_seconds=LONG_COOLDOWN_SECONDS)

    with pytest.raises(CircuitOpenError):
        await breaker.call(succeeding_operation)


async def test_breaker_recovers_after_cooldown() -> None:
    breaker = await open_breaker(failure_threshold=2, reset_seconds=NO_COOLDOWN_SECONDS)

    assert await breaker.call(succeeding_operation) == "ok"


async def test_a_success_between_failures_keeps_the_breaker_closed() -> None:
    breaker = AsyncCircuitBreaker("probe", failure_threshold=2, reset_seconds=LONG_COOLDOWN_SECONDS)
    await fail_repeatedly(breaker, failing_operation, RuntimeError, 1)
    await breaker.call(succeeding_operation)
    await fail_repeatedly(breaker, failing_operation, RuntimeError, 1)

    assert await breaker.call(succeeding_operation) == "ok"


async def test_cancelled_half_open_probe_does_not_wedge() -> None:
    breaker = await open_breaker(failure_threshold=1, reset_seconds=NO_COOLDOWN_SECONDS)
    probe = asyncio.create_task(breaker.call(asyncio.sleep, SLOW_PROBE_SECONDS))
    await asyncio.sleep(0)
    probe.cancel()
    with pytest.raises(asyncio.CancelledError):
        await probe

    assert await breaker.call(succeeding_operation) == "ok"


async def test_validation_errors_do_not_trip_breaker() -> None:
    breaker = AsyncCircuitBreaker("probe", failure_threshold=1, reset_seconds=LONG_COOLDOWN_SECONDS)

    await fail_repeatedly(breaker, invalid_request, ValidationError, REPEATED_MISTAKES)

    assert await breaker.call(succeeding_operation) == "ok"


async def test_a_half_open_probe_refused_as_a_client_mistake_does_not_wedge() -> None:
    breaker = await open_breaker(failure_threshold=1, reset_seconds=NO_COOLDOWN_SECONDS)
    await fail_repeatedly(breaker, invalid_request, ValidationError, 1)

    assert await breaker.call(succeeding_operation) == "ok"
