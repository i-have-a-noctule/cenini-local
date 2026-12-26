"""The provider Batch API of an image engine: many requests in one job, at the vendor's batch price."""

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Literal, Protocol, runtime_checkable

from ..domain import EffectiveRequest, ModelCapabilities, ProviderOutput

BatchVendor = Literal["openai", "google"]
BatchState = Literal["pending", "done", "failed", "cancelled", "expired"]


@dataclass(frozen=True)
class BatchLine:
    key: str
    """The job id; it comes back as the OpenAI custom_id, or by position from Gemini."""
    request: EffectiveRequest
    capabilities: ModelCapabilities


@dataclass(frozen=True)
class BatchHandle:
    vendor: BatchVendor
    batch_id: str
    keys: tuple[str, ...]


@dataclass(frozen=True)
class BatchLineResult:
    key: str
    output: ProviderOutput | None
    error: str | None


@runtime_checkable
class BatchImageEngine(Protocol):
    async def submit_batch(self, lines: Sequence[BatchLine]) -> BatchHandle | None:
        """None when the engine cannot take these lines as one batch; the caller runs them one by one."""
        ...

    async def poll_batch(self, handle: BatchHandle) -> BatchState: ...

    async def collect_batch(self, handle: BatchHandle) -> list[BatchLineResult]: ...

    async def cancel_batch(self, handle: BatchHandle) -> None: ...
