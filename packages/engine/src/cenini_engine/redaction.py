from urllib.parse import urlsplit, urlunsplit


def redacted_url(url: str) -> str:
    """The URL without its query or fragment: signed links carry their credential there."""
    parts = urlsplit(url)
    return urlunsplit((parts.scheme, parts.netloc, parts.path, "", ""))
