import socket

import pytest

from cenini_engine.domain import ProviderError
from cenini_engine.providers.http_client import build_http_client, post_json

TIMEOUT_SECONDS = 2.0


def closed_local_port() -> int:
    """A loopback port nothing listens on: the connection is refused at once, with no other host."""
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return int(probe.getsockname()[1])


async def test_a_network_error_names_the_operation_and_not_the_url() -> None:
    url = f"http://127.0.0.1:{closed_local_port()}/v1/images?token=secret"

    async with build_http_client(TIMEOUT_SECONDS) as client:
        with pytest.raises(ProviderError) as failed:
            await post_json(client, "fal", url, headers={}, payload={}, timeout=TIMEOUT_SECONDS)

    assert "request network error (ConnectError)" in str(failed.value)
    assert "127.0.0.1" not in str(failed.value)
    assert "secret" not in str(failed.value)
