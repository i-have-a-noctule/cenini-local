from collections.abc import Sequence

from .suggestions import lookup_failure


class ImageMcpError(Exception):
    pass


class ConfigurationError(ImageMcpError):
    pass


class ValidationError(ImageMcpError):
    pass


class UnknownProviderError(ValidationError):
    def __init__(self, provider: str, candidates: Sequence[str]) -> None:
        super().__init__(
            lookup_failure(
                f"Unknown provider '{provider}'.",
                provider,
                candidates,
                listing_label="Providers",
                next_step="Call cenini___check_status to see the providers and their models.",
            )
        )
        self.provider = provider


class UnknownModelError(ValidationError):
    """Lists the provider's models only when none is spelled close: a provider can offer a
    hundred models, and then the close matches are the useful part."""

    def __init__(self, model: str, provider: str, candidates: Sequence[str]) -> None:
        super().__init__(
            lookup_failure(
                f"Unknown model '{model}' for provider '{provider}'.",
                model,
                candidates,
                listing_label=f"Models of '{provider}'",
                next_step="Call cenini___check_status to see the models.",
                list_with_matches=False,
            )
        )
        self.provider = provider
        self.model = model


class ProviderError(ImageMcpError):
    """billing: the provider refused the call because the account has no credit or no billing."""

    def __init__(
        self, provider: str, message: str, *, status: int | None = None, billing: bool = False
    ) -> None:
        suffix = f" (HTTP {status})" if status else ""
        super().__init__(f"[{provider}] {message}{suffix}")
        self.provider = provider
        self.status = status
        self.billing = billing


class ProviderTimeout(ProviderError):
    pass


class CircuitOpenError(ProviderError):
    pass


class TransformError(ImageMcpError):
    pass
