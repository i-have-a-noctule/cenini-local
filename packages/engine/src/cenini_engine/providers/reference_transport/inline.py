import base64
from collections.abc import Sequence

from ...domain import InputImage, ModelCapabilities
from ..ports import ReferenceBlob

INLINE_TRANSPORTS = frozenset({"data_url", "bytes"})


class InlineBytesTransport:
    """Sends reference bytes inside the provider request (data URL / base64)."""

    def supports(self, capabilities: ModelCapabilities) -> bool:
        return bool(INLINE_TRANSPORTS.intersection(capabilities.input_transport))

    async def prepare(self, blobs: Sequence[ReferenceBlob]) -> tuple[InputImage, ...]:
        return tuple(
            InputImage(
                b64=base64.b64encode(blob.data).decode("ascii"),
                media_type=blob.media_type,
                role=blob.role,
            )
            for blob in blobs
        )
