import asyncio
from dataclasses import dataclass
from io import BytesIO

from PIL import Image

from ..domain import OutputFormat, TransformError, TransformOptions

PIL_FORMAT_BY_OUTPUT_FORMAT = {
    OutputFormat.PNG: "PNG",
    OutputFormat.JPEG: "JPEG",
    OutputFormat.WEBP: "WEBP",
}
PIL_FORMAT_BY_MEDIA_TYPE = {
    "image/png": "PNG",
    "image/jpeg": "JPEG",
    "image/webp": "WEBP",
}
QUALITY_BACKED_FORMATS = ("JPEG", "WEBP")
THUMBNAIL_MAX_SIDE = 512
THUMBNAIL_QUALITY = 75
FLATTEN_REQUIRED_MODES = ("RGBA", "LA", "P")


@dataclass(frozen=True)
class TransformedImage:
    data: bytes
    media_type: str
    width: int | None
    height: int | None


async def apply_transform(
    image_bytes: bytes,
    options: TransformOptions,
    media_type: str,
    *,
    output_format: OutputFormat | None,
) -> TransformedImage:
    """output_format None keeps the format of media_type."""
    has_no_effect = (
        output_format is None and options.quality is None and options.max_dimension is None
    )
    if has_no_effect:
        return TransformedImage(image_bytes, media_type, None, None)
    return await asyncio.to_thread(_transform_sync, image_bytes, options, media_type, output_format)


async def make_thumbnail(image_bytes: bytes, max_side: int = THUMBNAIL_MAX_SIDE) -> bytes:
    return await asyncio.to_thread(_thumbnail_sync, image_bytes, max_side)


async def probe_dimensions(image_bytes: bytes) -> tuple[int, int] | None:
    """Reads the size from the image header without decoding the pixels."""
    return await asyncio.to_thread(_probe_dimensions_sync, image_bytes)


def _transform_sync(
    image_bytes: bytes,
    options: TransformOptions,
    media_type: str,
    output_format: OutputFormat | None,
) -> TransformedImage:
    try:
        with Image.open(BytesIO(image_bytes)) as image:
            if options.max_dimension is not None:
                image.thumbnail((options.max_dimension, options.max_dimension))
            pil_format = _pil_format(output_format, media_type)
            save_image: Image.Image = image
            flattens_to_opaque = pil_format == "JPEG" and image.mode in FLATTEN_REQUIRED_MODES
            if flattens_to_opaque:
                save_image = _flattened_to_rgb(image)
            buffer = BytesIO()
            save_image.save(buffer, format=pil_format, **_quality_kwargs(options, pil_format))
            return TransformedImage(
                buffer.getvalue(),
                _media_type_for(output_format, media_type),
                image.width,
                image.height,
            )
    except (OSError, ValueError, KeyError, ZeroDivisionError) as error:
        raise TransformError(f"cannot transform image: {error}") from error


def _pil_format(output_format: OutputFormat | None, media_type: str) -> str:
    if output_format is not None:
        return PIL_FORMAT_BY_OUTPUT_FORMAT[output_format]
    return PIL_FORMAT_BY_MEDIA_TYPE[media_type]


def _media_type_for(output_format: OutputFormat | None, original_media_type: str) -> str:
    return f"image/{output_format}" if output_format else original_media_type


def _flattened_to_rgb(image: Image.Image) -> Image.Image:
    flattened = image.convert("RGBA")
    background = Image.new("RGB", flattened.size, (0, 0, 0))
    background.paste(flattened, mask=flattened.split()[-1])
    return background


def _quality_kwargs(options: TransformOptions, pil_format: str) -> dict[str, int]:
    if options.quality is not None and pil_format in QUALITY_BACKED_FORMATS:
        return {"quality": options.quality}
    return {}


def _probe_dimensions_sync(image_bytes: bytes) -> tuple[int, int] | None:
    try:
        with Image.open(BytesIO(image_bytes)) as image:
            return image.size
    except (OSError, ValueError):
        return None


def _thumbnail_sync(image_bytes: bytes, max_side: int) -> bytes:
    try:
        with Image.open(BytesIO(image_bytes)) as image:
            image.thumbnail((max_side, max_side))
            buffer = BytesIO()
            image.save(buffer, format="WEBP", quality=THUMBNAIL_QUALITY)
            return buffer.getvalue()
    except (OSError, ValueError) as error:
        raise TransformError(f"cannot make thumbnail: {error}") from error
