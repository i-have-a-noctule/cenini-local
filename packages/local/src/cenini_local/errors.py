from collections.abc import Sequence
from pathlib import Path

from cenini_engine.domain import ConfigurationError, ValidationError

NO_PROVIDER_MESSAGE = (
    "No provider key is set. Ask the user to add OPENAI_API_KEY, OPENROUTER_API_KEY, FAL_KEY, "
    "REPLICATE_API_TOKEN or GEMINI_API_KEY to this server's env in their MCP client config, "
    "then restart the server."
)


class NoProviderConfiguredError(ConfigurationError):
    def __init__(self) -> None:
        super().__init__(NO_PROVIDER_MESSAGE)


class ProviderNotReadyError(ValidationError):
    def __init__(self, provider: str, ready_providers: Sequence[str]) -> None:
        ready = ", ".join(ready_providers) or "none"
        super().__init__(
            f"Provider '{provider}' has no key on this computer. Ready providers: {ready}. "
            "Call cenini___check_status to see them."
        )
        self.provider = provider


class UnknownBatchError(ValidationError):
    def __init__(self, batch_id: str) -> None:
        super().__init__(f"Unknown batch_id '{batch_id}'. Pass the batch_id of generate_image.")


class UnknownJobError(ValidationError):
    def __init__(self, job_id: str) -> None:
        super().__init__(f"Unknown job_id '{job_id}'. Pass a job_id of generate_image.")


class OutputFolderError(ConfigurationError):
    def __init__(self, output_dir: Path, reason: str) -> None:
        super().__init__(
            f"Cannot save images to {output_dir}: {reason}. Ask the user to set CENINI_OUTPUT_DIR "
            "in this server's env to a folder they can write, then restart the server."
        )
        self.output_dir = output_dir
