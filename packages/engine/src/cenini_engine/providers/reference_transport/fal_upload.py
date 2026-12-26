import asyncio
from collections.abc import Sequence

import httpx

from ...domain import InputImage, ModelCapabilities, ProviderError
from ...domain.ids import new_ulid
from ...domain.media import extension_for
from ..http_client import post_json, put_bytes
from ..ports import ReferenceBlob

UPLOAD_INITIATE_PATH = "/storage/upload/initiate"
FAL_PROVIDER = "fal"
UPLOAD_TIMEOUT_SECONDS = 60.0


class FalUploadTransport:
    """Uploads references to the caller's own fal storage and passes fal's file URLs."""

    def __init__(self, client: httpx.AsyncClient, api_key: str, storage_base_url: str) -> None:
        self._client = client
        self._api_key = api_key
        self._upload_initiate_url = f"{storage_base_url}{UPLOAD_INITIATE_PATH}"

    def supports(self, capabilities: ModelCapabilities) -> bool:
        return capabilities.provider == FAL_PROVIDER and "url" in capabilities.input_transport

    async def prepare(self, blobs: Sequence[ReferenceBlob]) -> tuple[InputImage, ...]:
        return tuple(await asyncio.gather(*(self._upload(blob) for blob in blobs)))

    async def _upload(self, blob: ReferenceBlob) -> InputImage:
        initiated = await post_json(
            self._client,
            FAL_PROVIDER,
            self._upload_initiate_url,
            headers={"Authorization": f"Key {self._api_key}"},
            payload={
                "content_type": blob.media_type,
                "file_name": f"{new_ulid()}.{extension_for(blob.media_type)}",
            },
            timeout=UPLOAD_TIMEOUT_SECONDS,
        )
        upload_url, file_url = initiated.get("upload_url"), initiated.get("file_url")
        if not upload_url or not file_url:
            raise ProviderError(FAL_PROVIDER, "storage upload did not return upload_url/file_url")
        await put_bytes(
            self._client,
            FAL_PROVIDER,
            upload_url,
            data=blob.data,
            headers={"Content-Type": blob.media_type},
            timeout=UPLOAD_TIMEOUT_SECONDS,
        )
        return InputImage(url=file_url, media_type=blob.media_type, role=blob.role)
