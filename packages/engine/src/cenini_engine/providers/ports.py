from collections.abc import Sequence
from dataclasses import dataclass
from typing import Literal, Protocol, runtime_checkable

from ..domain import EffectiveRequest, InputImage, ModelCapabilities, ProviderOutput


@runtime_checkable
class AsyncImageProvider(Protocol):
    name: str

    async def generate(
        self, request: EffectiveRequest, capabilities: ModelCapabilities
    ) -> ProviderOutput: ...


@dataclass(frozen=True)
class ReferenceBlob:
    data: bytes
    media_type: str
    role: Literal["content", "style", "character"] = "content"


@runtime_checkable
class ReferenceTransport(Protocol):
    """How reference image bytes reach one provider; never a Cenini-hosted URL."""

    def supports(self, capabilities: ModelCapabilities) -> bool: ...

    async def prepare(self, blobs: Sequence[ReferenceBlob]) -> tuple[InputImage, ...]: ...
