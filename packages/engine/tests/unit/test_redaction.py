import pytest

from cenini_engine.redaction import redacted_url

SIGNED_CDN_URL = (
    "https://d1abc.cloudfront.net/boxes/k.png?Expires=1&Key-Pair-Id=K1&Signature=secret#frag"
)
PRESIGNED_S3_URL = "https://bucket.s3.amazonaws.com/k.png?X-Amz-Signature=secret&X-Amz-Credential=c"


@pytest.mark.parametrize(
    ("signed_url", "kept"),
    [
        (SIGNED_CDN_URL, "https://d1abc.cloudfront.net/boxes/k.png"),
        (PRESIGNED_S3_URL, "https://bucket.s3.amazonaws.com/k.png"),
        ("https://example.test/plain.png", "https://example.test/plain.png"),
    ],
)
def test_redacted_url_keeps_scheme_host_and_path_only(signed_url: str, kept: str) -> None:
    assert redacted_url(signed_url) == kept
