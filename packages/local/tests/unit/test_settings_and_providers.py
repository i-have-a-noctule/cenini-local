from pathlib import Path

import httpx
import pytest

from cenini_local.providers import configured_providers
from cenini_local.settings import LocalSettings

LOCAL_VARIABLES = (
    "OPENAI_API_KEY",
    "OPENROUTER_API_KEY",
    "FAL_KEY",
    "REPLICATE_API_TOKEN",
    "GEMINI_API_KEY",
    "CENINI_OUTPUT_DIR",
    "CENINI_DEFAULT_PROVIDER",
)


@pytest.fixture(autouse=True)
def clean_environment(monkeypatch: pytest.MonkeyPatch) -> None:
    for variable in LOCAL_VARIABLES:
        monkeypatch.delenv(variable, raising=False)


def test_images_go_to_a_folder_in_the_working_directory_by_default() -> None:
    assert LocalSettings().output_dir == Path.cwd() / "cenini-images"


def test_the_output_folder_follows_its_variable(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    monkeypatch.setenv("CENINI_OUTPUT_DIR", str(tmp_path / "art"))

    assert LocalSettings().output_dir == tmp_path / "art"


async def test_only_the_providers_with_a_key_are_configured(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("FAL_KEY", "fal-secret")
    monkeypatch.setenv("OPENAI_API_KEY", "")

    async with httpx.AsyncClient() as client:
        providers = configured_providers(LocalSettings(), client)

    assert list(providers) == ["fal"]


def test_a_key_never_shows_in_the_settings_text(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("FAL_KEY", "fal-secret")

    assert "fal-secret" not in repr(LocalSettings())
