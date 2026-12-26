from dataclasses import dataclass
from pathlib import Path
from typing import Literal

from cenini_engine.domain import (
    AspectRatio,
    GenerationRequest,
    OutputFormat,
    Quality,
    Resolution,
)
from pydantic import BaseModel, ConfigDict, Field

MAX_BATCH_IMAGES = 15
MAX_WAIT_SECONDS = 45

JobState = Literal["running", "completed", "failed"]


@dataclass(frozen=True)
class LocalImage:
    index: int
    path: Path
    media_type: str
    width: int | None
    height: int | None
    thumb_data_uri: str | None
    """A small WebP of the image for the card; None when the image cannot be decoded."""


@dataclass(frozen=True)
class LocalResult:
    generation_id: str
    provider: str
    model: str
    images: tuple[LocalImage, ...]
    downgrades: tuple[str, ...]
    duration_seconds: float
    cost: float | None


@dataclass(frozen=True)
class LocalJob:
    job_id: str
    batch_id: str
    session: str
    request: GenerationRequest
    state: JobState
    created_at_ms: int
    updated_at_ms: int
    sequence: int
    result: LocalResult | None = None
    error: str | None = None


@dataclass(frozen=True)
class LocalBatch:
    batch_id: str
    session: str
    job_ids: tuple[str, ...]
    first_sequence: int


class ImageFields(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    scene: str | None = None
    description: str | None = None
    provider: str | None = None
    model: str | None = None
    aspect_ratio: AspectRatio | None = None
    resolution: Resolution | None = None
    quality: Quality | None = None
    transparency: bool | None = None
    output_format: OutputFormat | None = None
    input_images: list[str] | None = None
    seed: int | None = None


class GenerateImageArguments(ImageFields):
    images: list[ImageFields] | None = Field(default=None, max_length=MAX_BATCH_IMAGES)


class CheckGenerationArguments(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    batch_id: str | None = None
    job_id: str | None = None
    wait_seconds: int = Field(default=MAX_WAIT_SECONDS, ge=0, le=MAX_WAIT_SECONDS)


class CheckStatusArguments(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")


class GenerationFeedArguments(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    session: str
    since_ms: int | None = None
