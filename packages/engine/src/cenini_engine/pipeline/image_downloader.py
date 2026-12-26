import httpx

from ..domain import ProviderError, ProviderTimeout


async def download_image(
    client: httpx.AsyncClient,
    url: str,
    *,
    provider_name: str,
    max_bytes: int,
    timeout_seconds: int,
) -> bytes:
    try:
        async with client.stream("GET", url, timeout=timeout_seconds) as response:
            if response.status_code >= 300:
                raise ProviderError(
                    provider_name,
                    f"download failed (HTTP {response.status_code})",
                    status=response.status_code,
                )
            chunks: list[bytes] = []
            received_bytes = 0
            async for chunk in response.aiter_bytes():
                received_bytes += len(chunk)
                if received_bytes > max_bytes:
                    raise ProviderError(provider_name, f"download exceeded {max_bytes} byte cap")
                chunks.append(chunk)
            return b"".join(chunks)
    except httpx.TimeoutException as error:
        raise ProviderTimeout(
            provider_name, f"download timed out after {timeout_seconds}s"
        ) from error
    except httpx.HTTPError as error:
        raise ProviderError(
            provider_name, f"download network error ({type(error).__name__})"
        ) from error
