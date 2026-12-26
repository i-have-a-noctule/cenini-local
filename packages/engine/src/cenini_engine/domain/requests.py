from collections.abc import Mapping
from dataclasses import dataclass, field
from typing import Literal

from .enums import AspectRatio, OutputFormat, Quality, Resolution
from .errors import ValidationError
from .results import DEFAULT_IMAGE_MEDIA_TYPE
from .size_plans import QualityPlan, SizePlan

InputImageRole = Literal["content", "style", "character", "edit"]


@dataclass(frozen=True)
class InputImage:
    url: str | None = None
    b64: str | None = None
    media_type: str = DEFAULT_IMAGE_MEDIA_TYPE
    role: InputImageRole = "content"

    def __post_init__(self) -> None:
        if bool(self.url) == bool(self.b64):
            raise ValidationError("InputImage needs exactly one of url / b64")

    def to_data_url(self) -> str:
        if self.url is not None:
            return self.url
        assert self.b64 is not None  # InputImage requires exactly one of url / b64
        if self.b64.startswith("data:"):
            return self.b64
        return f"data:{self.media_type};base64,{self.b64}"

    def raw_b64(self) -> str | None:
        if self.b64 is None:
            return None
        return self.b64.split(",", 1)[-1] if self.b64.startswith("data:") else self.b64


@dataclass(frozen=True)
class TransformOptions:
    quality: int | None = None
    max_dimension: int | None = None


@dataclass(frozen=True)
class GenerationRequest:
    """What the agent asked for; None means "not specified" so styles and defaults can fill it."""

    scene: str
    description: str | None = None
    style: str | None = None
    provider: str | None = None
    model: str | None = None
    n: int = 1
    aspect_ratio: AspectRatio | None = None
    resolution: Resolution | None = None
    quality: Quality | None = None
    transparency: bool | None = None
    output_format: OutputFormat | None = None
    input_images: tuple[InputImage, ...] = ()
    tags: Mapping[str, str] = field(default_factory=dict)
    upload: bool | None = None
    keep_outputs: bool = False
    output_quality: int | None = None
    max_dimension: int | None = None
    seed: int | None = None


@dataclass(frozen=True)
class EffectiveRequest:
    """GenerationRequest after style, defaults and normalization against one model.

    native_format is what the provider is asked for (None lets the model pick); output_format
    is what the agent receives, converted by Cenini when the provider returned another format
    (None keeps the provider's format)."""

    base: GenerationRequest
    model: str
    prompt: str
    aspect_ratio: AspectRatio
    resolution: Resolution
    quality: Quality
    transparency: bool
    native_format: OutputFormat | None
    output_format: OutputFormat | None
    call_count: int
    images_per_call: int
    input_images: tuple[InputImage, ...]
    seed: int | None = None
    downgrades: tuple[str, ...] = ()
    size_plan: SizePlan | None = None
    quality_plan: QualityPlan | None = None
    engine_model: str | None = None
    """The vendor model behind a credits engine; None outside Cenini credits."""


@dataclass(frozen=True)
class RequestDefaults:
    """What a request gets for each size and format field it leaves unset."""

    aspect_ratio: AspectRatio
    resolution: Resolution
    quality: Quality
    transparency: bool
    output_format: OutputFormat
