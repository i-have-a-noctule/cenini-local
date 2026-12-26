import asyncio
from collections.abc import Sequence

import httpx

from ...domain import InputImage, ModelCapabilities, ProviderError
from ...domain.ids import new_ulid
from ...domain.media import extension_for
from ..http_client import post_multipart
from ..ports import ReferenceBlob

FILES_PATH = "/v1/files"
REPLICATE_PROVIDER = "replicate"
UPLOAD_TIMEOUT_SECONDS = 60.0


class ReplicateFilesTransport:
    """Uploads references to the caller's Replicate Files and passes their URLs."""

    def __init__(self, client: httpx.AsyncClient, api_key: str, api_base_url: str) -> None:
        self._client = client
        self._api_key = api_key
        self._files_url = f"{api_base_url}{FILES_PATH}"

    def supports(self, capabilities: ModelCapabilities) -> bool:
        return capabilities.provider == REPLICATE_PROVIDER and "url" in capabilities.input_transport

    async def prepare(self, blobs: Sequence[ReferenceBlob]) -> tuple[InputImage, ...]:
        return tuple(await asyncio.gather(*(self._upload(blob) for blob in blobs)))

    async def _upload(self, blob: ReferenceBlob) -> InputImage:
        file_name = f"{new_ulid()}.{extension_for(blob.media_type)}"
        uploaded = await post_multipart(
            self._client,
            REPLICATE_PROVIDER,
            self._files_url,
            headers={"Authorization": f"Bearer {self._api_key}"},
            files={"content": (file_name, blob.data, blob.media_type)},
            timeout=UPLOAD_TIMEOUT_SECONDS,
        )
        file_url = (uploaded.get("urls") or {}).get("get")
        if not isinstance(file_url, str):
            raise ProviderError(REPLICATE_PROVIDER, f"file upload returned no url: {uploaded}")
        return InputImage(url=file_url, media_type=blob.media_type, role=blob.role)
