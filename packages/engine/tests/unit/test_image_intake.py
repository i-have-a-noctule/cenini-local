import hashlib
import io
from dataclasses import replace

import pytest
from PIL import Image

from cenini_engine.domain import ValidationError
from cenini_engine.pipeline.image_intake import IntakeLimits, detect_format, inspect_image

MAX_BYTES = 5_000_000
MAX_SIDE = 256
LIMITS = IntakeLimits(max_bytes=MAX_BYTES, max_pixels=40_000_000, max_side=MAX_SIDE)
BOMB_LIMITS = IntakeLimits(MAX_BYTES, 1000, MAX_SIDE)
RED = (255, 0, 0)
CLEAR_RED = (255, 0, 0, 0)
BLUE = (0, 0, 255)
TRUNCATED_LENGTH = 400
FRAME_SIDE = 32
FULLY_TRANSPARENT = 0


def encoded(
    image_format: str,
    size: tuple[int, int] = (64, 64),
    mode: str = "RGB",
    color: tuple[int, ...] = RED,
) -> bytes:
    buffer = io.BytesIO()
    Image.new(mode, size, color=color).save(buffer, format=image_format)
    return buffer.getvalue()


def animated_webp() -> bytes:
    frames = [Image.new("RGB", (FRAME_SIDE, FRAME_SIDE), color) for color in (RED, BLUE)]
    buffer = io.BytesIO()
    frames[0].save(buffer, format="WEBP", save_all=True, append_images=frames[1:])
    return buffer.getvalue()


def alpha_at_origin(image_bytes: bytes) -> int:
    with Image.open(io.BytesIO(image_bytes)) as image:
        alpha: int = image.convert("RGBA").getpixel((0, 0))[3]  # type: ignore[index]
        return alpha


def test_png_is_reencoded_in_its_family_and_downscaled() -> None:
    inspected = inspect_image(encoded("PNG", (512, 128)), LIMITS)

    assert (inspected.media_type, inspected.width, inspected.height) == ("image/png", 256, 64)


def test_an_inspected_image_carries_the_sha256_of_its_reencoded_bytes() -> None:
    inspected = inspect_image(encoded("PNG"), LIMITS)

    assert inspected.sha256 == hashlib.sha256(inspected.data).hexdigest()


@pytest.mark.parametrize(
    ("image_format", "media_type", "stored_format"),
    [("JPEG", "image/jpeg", "jpeg"), ("WEBP", "image/webp", "webp")],
)
def test_jpeg_and_webp_stay_in_their_format(
    image_format: str, media_type: str, stored_format: str
) -> None:
    inspected = inspect_image(encoded(image_format), LIMITS)

    assert (inspected.media_type, detect_format(inspected.data)) == (media_type, stored_format)


@pytest.mark.parametrize("image_format", ["PNG", "WEBP"])
def test_a_transparent_image_keeps_its_transparency(image_format: str) -> None:
    transparent = encoded(image_format, mode="RGBA", color=CLEAR_RED)

    inspected = inspect_image(transparent, LIMITS)

    assert alpha_at_origin(inspected.data) == FULLY_TRANSPARENT


@pytest.mark.parametrize(
    "payload",
    [
        encoded("GIF"),
        b"<svg xmlns='http://www.w3.org/2000/svg'/>",
        b"%PDF-1.7\n",
        encoded("PNG") + b"PK\x03\x04payload",
        encoded("WEBP") + b"PK\x03\x04payload",
    ],
    ids=["gif", "svg", "pdf", "png with a zip after it", "webp with a zip after it"],
)
def test_non_images_and_polyglots_are_rejected(payload: bytes) -> None:
    with pytest.raises(ValidationError):
        inspect_image(payload, LIMITS)


def test_truncated_jpeg_is_rejected() -> None:
    with pytest.raises(ValidationError):
        inspect_image(encoded("JPEG", (256, 256))[:TRUNCATED_LENGTH], LIMITS)


def test_an_image_one_byte_over_the_byte_limit_is_rejected() -> None:
    payload = encoded("PNG")

    with pytest.raises(ValidationError, match="bytes"):
        inspect_image(payload, replace(LIMITS, max_bytes=len(payload) - 1))


def test_an_image_below_the_smallest_side_is_rejected() -> None:
    with pytest.raises(ValidationError, match="at least"):
        inspect_image(encoded("PNG", (LIMITS.min_side - 1, 64)), LIMITS)


def test_an_image_exactly_at_the_byte_and_side_limits_is_accepted() -> None:
    payload = encoded("PNG", (LIMITS.min_side, 64))

    inspected = inspect_image(payload, replace(LIMITS, max_bytes=len(payload)))

    assert inspected.width == LIMITS.min_side


def test_decompression_bomb_is_rejected_before_decode() -> None:
    with pytest.raises(ValidationError, match="pixels"):
        inspect_image(encoded("PNG", (128, 128)), BOMB_LIMITS)


def test_animated_webp_is_rejected() -> None:
    with pytest.raises(ValidationError, match="animated"):
        inspect_image(animated_webp(), LIMITS)


def test_format_is_read_from_bytes_only() -> None:
    assert detect_format(encoded("WEBP")) == "webp"


def test_an_unsupported_format_is_not_detected() -> None:
    assert detect_format(b"GIF89a") is None
