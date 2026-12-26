from collections.abc import Mapping
from dataclasses import dataclass
from typing import Literal

DEFAULT_IMAGE_MEDIA_TYPE = "image/png"

CostKind = Literal["exact", "estimated", "unknown"]
PriceTier = Literal["standard", "batch"]

INPUT_TEXT_TOKENS = "input_text_tokens"
INPUT_IMAGE_TOKENS = "input_image_tokens"
OUTPUT_TEXT_TOKENS = "output_text_tokens"
OUTPUT_IMAGE_TOKENS = "output_image_tokens"


@dataclass(frozen=True)
class ProviderImage:
    data: bytes | None = None
    url: str | None = None
    media_type: str = DEFAULT_IMAGE_MEDIA_TYPE
    width: int | None = None
    height: int | None = None


@dataclass(frozen=True)
class ProviderOutput:
    images: tuple[ProviderImage, ...]
    model: str
    usage: Mapping[str, float] | None = None
    price_tier: PriceTier = "standard"


@dataclass(frozen=True)
class ReferenceUsage:
    as_images: int = 0
    as_text: int = 0
    agent_images: int = 0
