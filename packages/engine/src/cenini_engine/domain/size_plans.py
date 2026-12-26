from collections.abc import Mapping
from dataclasses import dataclass, field

from .capabilities import SizeSpec
from .enums import AspectRatio, Quality, Resolution

PIXELS_PER_MEGAPIXEL = 1_000_000
MEGAPIXEL_TIER_SUFFIX = "MP"


@dataclass(frozen=True)
class SizePlan:
    """The concrete size every adapter spells in its provider dialect.

    native_tier is true when the provider receives the tier string and picks the
    pixels itself; false when the exact width and height are the request."""

    width: int
    height: int
    aspect_ratio: AspectRatio
    tier: Resolution
    native_tier: bool


@dataclass(frozen=True)
class QualityPlan:
    """The quality knob setting merged verbatim into the provider payload.

    payload is empty when the model has no quality control or the provider's own
    default was requested (Quality.AUTO); quality is None in both cases."""

    quality: Quality | None
    payload: Mapping[str, object] = field(default_factory=dict)


def nearest_megapixel_tier(size_plan: SizePlan, tiers: tuple[str, ...]) -> str:
    plan_megapixels = size_plan.width * size_plan.height / PIXELS_PER_MEGAPIXEL
    return min(tiers, key=lambda tier: abs(tier_megapixels(tier) - plan_megapixels))


def tier_megapixels(tier: str) -> float:
    return float(tier.removesuffix(MEGAPIXEL_TIER_SUFFIX).strip())


def requested_megapixels(size_plan: SizePlan, size_spec: SizeSpec | None) -> float:
    """The area the provider is asked for: a model sized in megapixel tiers gets the tier
    nearest to the plan, not the plan's own area."""
    is_sized_in_megapixel_tiers = (
        size_spec is not None and "megapixels" in size_spec.modes and bool(size_spec.tiers)
    )
    if size_spec is None or not is_sized_in_megapixel_tiers:
        return size_plan.width * size_plan.height / PIXELS_PER_MEGAPIXEL
    return tier_megapixels(nearest_megapixel_tier(size_plan, size_spec.tiers))
