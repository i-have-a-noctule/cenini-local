from collections.abc import Iterable, Iterator, Mapping
from dataclasses import dataclass, field
from datetime import date
from typing import Literal

from .errors import UnknownModelError

ImageInputRole = Literal["content", "style", "character", "mask"]
InputTransport = Literal["data_url", "bytes", "url"]
PricingUnit = Literal["image", "megapixel", "token"]
ModelStatus = Literal["ga", "preview", "deprecated"]
SizeMode = Literal[
    "aspect_ratio",
    "tiers",
    "resolution",
    "pixels",
    "megapixels",
    "ratio_size",
    "presets",
    "whitelist",
]
QualityKnob = Literal["enum", "steps", "mode", "none"]


@dataclass(frozen=True)
class ImageInputField:
    name: str
    role: ImageInputRole
    max: int | None
    required: bool
    accepts_list: bool


@dataclass(frozen=True)
class ModelPricing:
    unit: PricingUnit
    price_usd: float | None
    resolution_prices: Mapping[str, float] = field(default_factory=dict)


@dataclass(frozen=True)
class PixelRules:
    min_side: int
    max_side: int
    multiple_of: int = 1
    min_area: int | None = None
    max_area: int | None = None
    ratio_range: tuple[float, float] | None = None


@dataclass(frozen=True)
class SizeSpec:
    """The legacy aspect_ratios/resolutions arrays stay authoritative for the web."""

    modes: tuple[SizeMode, ...]
    aspect_ratios: tuple[str, ...] = ()
    tiers: tuple[str, ...] = ()
    pixel: PixelRules | None = None
    size_param: str = "size"


@dataclass(frozen=True)
class QualityKnobs:
    knob: QualityKnob
    values: tuple[str, ...] = ()
    steps: tuple[int, int, int] | None = None
    guidance: tuple[float, float] | None = None
    modes: tuple[str, ...] = ()
    param: str = ""


@dataclass(frozen=True)
class PromptEnhanceSpec:
    """Prompt rewriting that would break seed determinism when left on."""

    param: str
    off_value: object


@dataclass(frozen=True)
class WatermarkSpec:
    default_on: bool
    param: str
    off_value: object


@dataclass(frozen=True)
class ModelCapabilities:
    provider: str
    model_id: str
    display_name: str
    task: Literal["t2i", "edit", "both"]
    image_inputs: tuple[ImageInputField, ...]
    max_reference_images: int
    min_reference_images: int
    input_transport: tuple[InputTransport, ...]
    aspect_ratios: tuple[str, ...]
    resolutions: tuple[str, ...]
    output_formats: tuple[str, ...]
    transparency: bool
    max_images_per_call: int
    seed: bool
    pricing: ModelPricing
    cost_source: Literal["response", "price_table"]
    status: ModelStatus
    size_spec: SizeSpec | None = None
    quality_knobs: QualityKnobs | None = None
    prompt_enhance: PromptEnhanceSpec | None = None
    watermark: WatermarkSpec | None = None
    background_param: str | None = None
    """The input that takes "transparent" or "opaque"; None when the model has no such input."""
    released: date | None = None
    """The vendor release date; None keeps the model out of every engine window."""
    batch: bool = False
    """The vendor Batch API accepts this model."""

    @property
    def accepts_images(self) -> bool:
        return self.max_reference_images > 0


class ModelCatalog:
    def __init__(self, models: Iterable[ModelCapabilities]) -> None:
        self._by_key = {(model.provider, model.model_id): model for model in models}

    def __iter__(self) -> Iterator[ModelCapabilities]:
        return iter(self._by_key.values())

    def get(self, provider: str, model_id: str) -> ModelCapabilities:
        capabilities = self._by_key.get((provider, model_id))
        if capabilities is None:
            offered = [model.model_id for model in self.models_for(provider)]
            raise UnknownModelError(model_id, provider, offered)
        return capabilities

    def provider_names(self) -> tuple[str, ...]:
        return tuple(sorted({provider for provider, _ in self._by_key}))

    def models_for(self, provider: str) -> tuple[ModelCapabilities, ...]:
        return tuple(model for (owner, _), model in self._by_key.items() if owner == provider)

    def providers_of(self, model_id: str) -> tuple[str, ...]:
        return tuple(sorted(owner for owner, candidate in self._by_key if candidate == model_id))

    def contains(self, provider: str, model_id: str) -> bool:
        return (provider, model_id) in self._by_key


@dataclass(frozen=True)
class ScorePillars:
    price: int
    correctness: int
    arena: int
    speed: int


@dataclass(frozen=True)
class ModelScore:
    """The Cenini Score of one model, shared by every endpoint that serves it."""

    key: str
    display_name: str
    score: int
    pillars: ScorePillars
    elo: int
    price_usd: float


class ModelScores:
    def __init__(self, scores: Iterable[tuple[str, str, ModelScore]]) -> None:
        self._by_endpoint = {(provider, model_id): score for provider, model_id, score in scores}

    def score_for(self, provider: str, model_id: str) -> ModelScore | None:
        return self._by_endpoint.get((provider, model_id))


REFERENCE_RESOLUTION = "1K"
REFERENCE_MEGAPIXELS = 1.048576
RANKED_TIER = 0
UNRANKED_TIER = 1


def reference_price_usd(pricing: ModelPricing) -> float | None:
    """One 1:1, 1K image, as scripts/build_scores.py prices it; token prices need a per-image
    token count the catalog does not carry, so they stay unknown."""
    price = pricing.resolution_prices.get(REFERENCE_RESOLUTION, pricing.price_usd)
    if price is None or pricing.unit == "token":
        return None
    return price * REFERENCE_MEGAPIXELS if pricing.unit == "megapixel" else price


def model_rank_key(
    model: ModelCapabilities, score: ModelScore | None
) -> tuple[int, int, int, float, str]:
    """Ranked models by score then correctness, both descending; then unranked ones by reference
    price, unknown last; then by name. The web picker sorts with the same key
    (catalog/model-scores.ts)."""
    if score is not None:
        return (RANKED_TIER, -score.score, -score.pillars.correctness, 0.0, model.display_name)
    price = reference_price_usd(model.pricing)
    is_price_unknown = price is None
    return (UNRANKED_TIER, 0, int(is_price_unknown), price or 0.0, model.display_name)
