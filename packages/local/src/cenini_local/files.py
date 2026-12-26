import asyncio
import base64
import os
import re
from pathlib import Path

from cenini_engine.domain import TransformError
from cenini_engine.domain.media import extension_for
from cenini_engine.pipeline.image_transform import make_thumbnail

from .errors import OutputFolderError

THUMBNAIL_MAX_SIDE = 384
THUMBNAIL_MEDIA_TYPE = "image/webp"
SLUG_MAX_LENGTH = 40
SHORT_ID_LENGTH = 6
FALLBACK_SLUG = "image"
NON_SLUG_CHARACTERS = re.compile(r"[^a-z0-9]+")


def scene_slug(scene: str) -> str:
    slug = NON_SLUG_CHARACTERS.sub("-", scene.lower()).strip("-")[:SLUG_MAX_LENGTH].strip("-")
    return slug or FALLBACK_SLUG


class ImageFiles:
    """Writes each original into the output folder, which is created on the first write."""

    def __init__(self, output_dir: Path) -> None:
        self._output_dir = output_dir

    @property
    def output_dir(self) -> Path:
        return self._output_dir

    async def ensure_writable(self) -> None:
        """Runs before the provider is paid, so an unwritable folder never costs an image."""
        try:
            await asyncio.to_thread(self._output_dir.mkdir, parents=True, exist_ok=True)
        except OSError as error:
            raise OutputFolderError(self._output_dir, error.strerror or str(error)) from error
        is_writable = await asyncio.to_thread(os.access, self._output_dir, os.W_OK)
        if not is_writable:
            raise OutputFolderError(self._output_dir, "the folder is not writable")

    async def save(
        self, scene: str, generation_id: str, index: int, image_bytes: bytes, media_type: str
    ) -> Path:
        short_id = generation_id[-SHORT_ID_LENGTH:].lower()
        file_name = f"{scene_slug(scene)}-{short_id}-{index}.{extension_for(media_type)}"
        path = self._output_dir / file_name
        try:
            await asyncio.to_thread(self._write, path, image_bytes)
        except OSError as error:
            raise OutputFolderError(self._output_dir, error.strerror or str(error)) from error
        return path

    def _write(self, path: Path, image_bytes: bytes) -> None:
        self._output_dir.mkdir(parents=True, exist_ok=True)
        path.write_bytes(image_bytes)


async def thumbnail_data_uri(image_bytes: bytes) -> str | None:
    """The card shows this inline, so the server needs no HTTP port to serve images."""
    try:
        thumbnail = await make_thumbnail(image_bytes, max_side=THUMBNAIL_MAX_SIDE)
    except TransformError:
        return None
    return f"data:{THUMBNAIL_MEDIA_TYPE};base64,{base64.b64encode(thumbnail).decode()}"
