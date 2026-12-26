"""Same checks as apps/web/src/shared/media/image-intake.ts: decode, limit and re-encode untrusted
images. The re-encode is the malware control; a file that survives it holds only pixels.
Unlike the web, which turns everything but PNG into WebP, the core keeps the source format, so a
provider receives the colours an agent sent."""

import asyncio
import hashlib
import struct
from dataclasses import dataclass
from io import BytesIO
from typing import Literal

from PIL import Image, ImageOps

from ..domain import ValidationError

IntakeFormat = Literal["png", "jpeg", "webp"]

PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"
PNG_END_CHUNK = b"\x00\x00\x00\x00IEND\xaeB`\x82"
JPEG_SIGNATURE = b"\xff\xd8\xff"
RIFF_SIGNATURE = b"RIFF"
WEBP_FORM_TYPE = b"WEBP"
RIFF_HEADER_BYTES = 8
RIFF_PADDING_BYTE = 1
SINGLE_FRAME = 1
JPEG_QUALITY = 95
WEBP_QUALITY = 90
PIL_FORMAT_BY_INTAKE_FORMAT: dict[IntakeFormat, str] = {
    "png": "PNG",
    "jpeg": "JPEG",
    "webp": "WEBP",
}
MEDIA_TYPE_BY_INTAKE_FORMAT: dict[IntakeFormat, str] = {
    "png": "image/png",
    "jpeg": "image/jpeg",
    "webp": "image/webp",
}
ALPHA_MODES = ("RGBA", "LA", "PA")
UNREADABLE_MESSAGE = "input image is not a readable PNG, JPEG or WebP image"


@dataclass(frozen=True)
class IntakeLimits:
    max_bytes: int
    max_pixels: int
    max_side: int
    min_side: int = 16


@dataclass(frozen=True)
class InspectedImage:
    data: bytes
    media_type: str
    width: int
    height: int
    sha256: str


INPUT_IMAGE_LIMITS = IntakeLimits(max_bytes=10_000_000, max_pixels=40_000_000, max_side=4096)
REFERENCE_MAX_SIDE = 1536
REFERENCE_UPLOAD_LIMITS = IntakeLimits(
    max_bytes=5 * 1024 * 1024, max_pixels=40_000_000, max_side=REFERENCE_MAX_SIDE, min_side=64
)
"""A style reference an agent sends: the sides of REFERENCE_LIMITS in
apps/web/src/features/styles/reference-image.ts, whose 4 MB is only the Amplify body limit."""
GENERATION_REFERENCE_LIMITS = IntakeLimits(
    max_bytes=25 * 1024 * 1024, max_pixels=40_000_000, max_side=REFERENCE_MAX_SIDE, min_side=64
)
"""A buffered generation output becoming a reference: Cenini's own file, shrunk to that size."""


def detect_format(data: bytes) -> IntakeFormat | None:
    """The format read from the bytes only; names and declared media types are never trusted."""
    if data.startswith(PNG_SIGNATURE):
        return "png"
    if data.startswith(JPEG_SIGNATURE):
        return "jpeg"
    if data.startswith(RIFF_SIGNATURE) and data[RIFF_HEADER_BYTES:].startswith(WEBP_FORM_TYPE):
        return "webp"
    return None


def inspect_image(data: bytes, limits: IntakeLimits) -> InspectedImage:
    """Raises ValidationError for anything that is not one clean still PNG, JPEG or WebP."""
    if len(data) > limits.max_bytes:
        raise ValidationError(f"input image is larger than {limits.max_bytes} bytes")
    source_format = detect_format(data)
    if source_format is None:
        raise ValidationError("input image must be a PNG, JPEG or WebP image")
    if _has_trailing_payload(data, source_format):
        raise ValidationError(UNREADABLE_MESSAGE)
    try:
        with Image.open(BytesIO(data)) as image:
            _check_header(image, source_format, limits)
            image.load()
            return _reencode(image, source_format, limits)
    except (OSError, SyntaxError, Image.DecompressionBombError) as error:
        raise ValidationError(UNREADABLE_MESSAGE) from error


async def inspect_image_async(data: bytes, limits: IntakeLimits) -> InspectedImage:
    return await asyncio.to_thread(inspect_image, data, limits)


def _has_trailing_payload(data: bytes, source_format: IntakeFormat) -> bool:
    if source_format == "png":
        return not data.endswith(PNG_END_CHUNK)
    if source_format == "webp":
        (riff_size,) = struct.unpack_from("<I", data, len(RIFF_SIGNATURE))
        declared_length = riff_size + RIFF_HEADER_BYTES
        return len(data) not in (declared_length, declared_length + RIFF_PADDING_BYTE)
    return False


def _check_header(image: Image.Image, source_format: IntakeFormat, limits: IntakeLimits) -> None:
    if image.format != PIL_FORMAT_BY_INTAKE_FORMAT[source_format]:
        raise ValidationError(UNREADABLE_MESSAGE)
    width, height = image.size
    if width * height > limits.max_pixels:
        raise ValidationError(f"input image has more than {limits.max_pixels} pixels")
    if min(width, height) < limits.min_side:
        raise ValidationError(f"input image must be at least {limits.min_side} px on each side")
    if getattr(image, "n_frames", SINGLE_FRAME) > SINGLE_FRAME:
        raise ValidationError("animated images are not supported")


def _reencode(
    image: Image.Image, source_format: IntakeFormat, limits: IntakeLimits
) -> InspectedImage:
    upright = ImageOps.exif_transpose(image)
    upright.thumbnail((limits.max_side, limits.max_side))
    encodable = _encodable_mode(upright, source_format)
    buffer = BytesIO()
    if source_format == "png":
        encodable.save(buffer, format="PNG", optimize=True)
    elif source_format == "jpeg":
        encodable.save(buffer, format="JPEG", quality=JPEG_QUALITY)
    else:
        encodable.save(buffer, format="WEBP", quality=WEBP_QUALITY)
    reencoded = buffer.getvalue()
    return InspectedImage(
        data=reencoded,
        media_type=MEDIA_TYPE_BY_INTAKE_FORMAT[source_format],
        width=encodable.width,
        height=encodable.height,
        sha256=hashlib.sha256(reencoded).hexdigest(),
    )


def _encodable_mode(image: Image.Image, source_format: IntakeFormat) -> Image.Image:
    if source_format == "png":
        return image
    has_alpha = image.mode in ALPHA_MODES or "transparency" in image.info
    if source_format == "webp" and has_alpha:
        return image.convert("RGBA")
    return image.convert("RGB")
