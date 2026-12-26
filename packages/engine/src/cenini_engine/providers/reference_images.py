import base64

from ..domain import InputImage, ValidationError
from ..redaction import redacted_url


def reference_bytes(input_image: InputImage) -> bytes:
    """The decoded bytes of a reference image; every SDK engine wraps them in its own type."""
    image_b64 = input_image.raw_b64()
    if image_b64 is None:
        raise ValidationError(
            "this model accepts base64 input images only; "
            f"got url: {redacted_url(input_image.url or '')}"
        )
    return base64.b64decode(image_b64)
