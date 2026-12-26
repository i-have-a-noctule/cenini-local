from ..domain import UnknownProviderError
from .fal_ai import FalAIProvider
from .google_gemini import GoogleGeminiProvider
from .openai import OpenAIImageProvider
from .openrouter import OpenRouterImageProvider
from .replicate import ReplicateProvider

type UserKeyProviderClass = type[
    OpenAIImageProvider
    | OpenRouterImageProvider
    | FalAIProvider
    | ReplicateProvider
    | GoogleGeminiProvider
]

USER_KEY_PROVIDERS: dict[str, UserKeyProviderClass] = {
    provider.name: provider
    for provider in (
        OpenAIImageProvider,
        OpenRouterImageProvider,
        FalAIProvider,
        ReplicateProvider,
        GoogleGeminiProvider,
    )
}


def user_key_provider_class(name: str) -> UserKeyProviderClass:
    provider_class = USER_KEY_PROVIDERS.get(name)
    if provider_class is None:
        raise UnknownProviderError(name, sorted(USER_KEY_PROVIDERS))
    return provider_class
