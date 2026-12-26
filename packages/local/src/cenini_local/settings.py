from pathlib import Path

from pydantic import SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict

DEFAULT_OUTPUT_DIR = Path("cenini-images")


class LocalSettings(BaseSettings):
    """The provider keys keep their vendors' own variable names, so a key the user already
    exports works as it is. Nothing here is ever written to disk."""

    model_config = SettingsConfigDict(env_prefix="", extra="ignore", frozen=True)

    openai_api_key: SecretStr | None = None
    openrouter_api_key: SecretStr | None = None
    fal_key: SecretStr | None = None
    replicate_api_token: SecretStr | None = None
    gemini_api_key: SecretStr | None = None
    cenini_output_dir: Path = DEFAULT_OUTPUT_DIR
    cenini_default_provider: str | None = None

    @property
    def output_dir(self) -> Path:
        return self.cenini_output_dir.expanduser().resolve()

    def keys_by_provider(self) -> dict[str, SecretStr | None]:
        return {
            "openai": self.openai_api_key,
            "openrouter": self.openrouter_api_key,
            "fal": self.fal_key,
            "replicate": self.replicate_api_token,
            "google": self.gemini_api_key,
        }
