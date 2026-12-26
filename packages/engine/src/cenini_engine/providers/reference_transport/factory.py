import httpx

from ...domain import ModelCapabilities, ValidationError
from ..ports import ReferenceTransport
from ..replicate import REPLICATE_API_BASE_URL
from .fal_upload import FalUploadTransport
from .inline import InlineBytesTransport
from .replicate_files import ReplicateFilesTransport

INLINE_PAYLOAD_LIMIT_BYTES = 10_000_000
FAL_STORAGE_BASE_URL = "https://rest.alpha.fal.ai"


def select_transport(
    capabilities: ModelCapabilities,
    client: httpx.AsyncClient,
    api_key: str,
    payload_bytes: int,
    *,
    fal_storage_base_url: str = FAL_STORAGE_BASE_URL,
    replicate_api_base_url: str = REPLICATE_API_BASE_URL,
) -> ReferenceTransport:
    """Inline bytes first; the provider's own file store when inline is impossible or too big."""
    inline = InlineBytesTransport()
    uploads: list[ReferenceTransport] = [
        FalUploadTransport(client, api_key, fal_storage_base_url),
        ReplicateFilesTransport(client, api_key, replicate_api_base_url),
    ]
    upload = next((transport for transport in uploads if transport.supports(capabilities)), None)
    fits_inline = inline.supports(capabilities) and (
        payload_bytes <= INLINE_PAYLOAD_LIMIT_BYTES or upload is None
    )
    if fits_inline:
        return inline
    if upload is not None:
        return upload
    raise ValidationError(f"{capabilities.model_id} cannot receive reference images")
