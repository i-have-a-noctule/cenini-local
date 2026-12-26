import httpx
from cenini_engine.providers.ports import AsyncImageProvider
from cenini_engine.providers.registry import user_key_provider_class

from .settings import LocalSettings

GENERATION_TIMEOUT_SECONDS = 150.0


def configured_providers(
    settings: LocalSettings, client: httpx.AsyncClient
) -> dict[str, AsyncImageProvider]:
    """One provider for each key that is set, in the order of the settings."""
    return {
        provider_name: user_key_provider_class(provider_name)(
            client, api_key.get_secret_value(), timeout_seconds=GENERATION_TIMEOUT_SECONDS
        )
        for provider_name, api_key in settings.keys_by_provider().items()
        if api_key is not None and api_key.get_secret_value()
    }
