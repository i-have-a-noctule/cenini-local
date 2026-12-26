from typing import Any

import httpx

from ..domain import ProviderError, ProviderTimeout

ERROR_BODY_MAX_CHARS = 500
FIRST_UNSUCCESSFUL_STATUS = 300
INVALID_JSON_MESSAGE = "response is not valid JSON"


def build_http_client(timeout_seconds: float) -> httpx.AsyncClient:
    return httpx.AsyncClient(timeout=httpx.Timeout(timeout_seconds), follow_redirects=True)


async def post_json(
    client: httpx.AsyncClient,
    provider: str,
    url: str,
    *,
    headers: dict[str, str],
    payload: dict[str, Any],
    timeout: float,
) -> dict[str, Any]:
    response = await _send(
        client, provider, "POST", url, "request", timeout=timeout, headers=headers, json=payload
    )
    return _json_body(provider, response)


async def get_json(
    client: httpx.AsyncClient,
    provider: str,
    url: str,
    *,
    headers: dict[str, str],
    timeout: float,
) -> dict[str, Any]:
    response = await _send(
        client, provider, "GET", url, "request", timeout=timeout, headers=headers
    )
    return _json_body(provider, response)


async def put_bytes(
    client: httpx.AsyncClient,
    provider: str,
    url: str,
    *,
    data: bytes,
    headers: dict[str, str],
    timeout: float,
) -> None:
    await _send(
        client, provider, "PUT", url, "upload", timeout=timeout, headers=headers, content=data
    )


async def post_multipart(
    client: httpx.AsyncClient,
    provider: str,
    url: str,
    *,
    headers: dict[str, str],
    files: dict[str, tuple[str, bytes, str]],
    timeout: float,
) -> dict[str, Any]:
    response = await _send(
        client, provider, "POST", url, "upload", timeout=timeout, headers=headers, files=files
    )
    return _json_body(provider, response)


def _json_body(provider: str, response: httpx.Response) -> dict[str, Any]:
    try:
        body: dict[str, Any] = response.json()
    except ValueError as error:
        raise ProviderError(provider, INVALID_JSON_MESSAGE, status=response.status_code) from error
    return body


async def _send(
    client: httpx.AsyncClient,
    provider: str,
    method: str,
    url: str,
    operation: str,
    *,
    timeout: float,
    headers: dict[str, str],
    json: dict[str, Any] | None = None,
    content: bytes | None = None,
    files: dict[str, tuple[str, bytes, str]] | None = None,
) -> httpx.Response:
    try:
        response = await client.request(
            method, url, headers=headers, json=json, content=content, files=files, timeout=timeout
        )
    except httpx.TimeoutException as error:
        raise ProviderTimeout(provider, f"{operation} timed out after {timeout}s") from error
    except httpx.HTTPError as error:
        raise ProviderError(
            provider, f"{operation} network error ({type(error).__name__})"
        ) from error
    is_unsuccessful = response.status_code >= FIRST_UNSUCCESSFUL_STATUS
    if is_unsuccessful:
        raise ProviderError(
            provider, response.text[:ERROR_BODY_MAX_CHARS], status=response.status_code
        )
    return response
