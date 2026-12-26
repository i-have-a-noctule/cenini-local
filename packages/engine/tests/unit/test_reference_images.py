import pytest

from cenini_engine.domain import InputImage, ValidationError
from cenini_engine.providers.reference_images import reference_bytes

SIGNED_CDN_URL = (
    "https://d1abc.cloudfront.net/boxes/k.png?Expires=1&Key-Pair-Id=K1&Signature=secret"
)


def test_a_url_reference_image_error_leaves_the_signature_out() -> None:
    with pytest.raises(ValidationError) as refused:
        reference_bytes(InputImage(url=SIGNED_CDN_URL))

    assert "https://d1abc.cloudfront.net/boxes/k.png" in str(refused.value)
    assert "Signature" not in str(refused.value)
