from collections.abc import Sequence
from dataclasses import dataclass

from ..domain import CostKind, EffectiveRequest, ModelCapabilities, ProviderOutput
from ..domain.size_plans import requested_megapixels

DEFAULT_SIDE_PIXELS = 1024
PIXELS_PER_MEGAPIXEL = 1_000_000


@dataclass(frozen=True)
class CostQuote:
    """The price of one request before the provider call; None when no price is known. credits
    is set only for the cenini provider."""

    provider: str
    cost_usd: float | None
    credits: int | None = None
    engine_model: str | None = None
    """The vendor model behind a credits engine."""
    batchable: bool = False
    """The vendor Batch API accepts engine_model."""


def estimate_cost(
    capabilities: ModelCapabilities,
    outputs: Sequence[ProviderOutput],
    effective: EffectiveRequest,
) -> tuple[float | None, CostKind]:
    reported = [_reported_cost(output) for output in outputs]
    every_call_reported = bool(outputs) and all(cost is not None for cost in reported)
    if capabilities.cost_source == "response" and every_call_reported:
        return sum(cost for cost in reported if cost is not None), "exact"

    pricing = capabilities.pricing
    unit_price = pricing.resolution_prices.get(str(effective.resolution), pricing.price_usd)
    if unit_price is None:
        return None, "unknown"
    match pricing.unit:
        case "image":
            image_count = sum(len(output.images) for output in outputs)
            return unit_price * image_count, "estimated"
        case "megapixel":
            megapixels = sum(
                (image.width or DEFAULT_SIDE_PIXELS)
                * (image.height or DEFAULT_SIDE_PIXELS)
                / PIXELS_PER_MEGAPIXEL
                for output in outputs
                for image in output.images
            )
            return unit_price * megapixels, "estimated"
        case "token":
            image_tokens = sum(
                (output.usage or {}).get("output_image_tokens", 0) for output in outputs
            )
            return (unit_price * image_tokens, "estimated") if image_tokens else (None, "unknown")


def quote_cost(capabilities: ModelCapabilities, effective: EffectiveRequest) -> float | None:
    """Token prices need the output token count, so they have no quote before the call."""
    pricing = capabilities.pricing
    unit_price = pricing.resolution_prices.get(str(effective.resolution), pricing.price_usd)
    if unit_price is None:
        return None
    image_count = effective.images_per_call * effective.call_count
    match pricing.unit:
        case "image":
            return unit_price * image_count
        case "megapixel":
            return unit_price * _requested_megapixels(capabilities, effective) * image_count
        case "token":
            return None


def _requested_megapixels(capabilities: ModelCapabilities, effective: EffectiveRequest) -> float:
    if effective.size_plan is None:
        return DEFAULT_SIDE_PIXELS * DEFAULT_SIDE_PIXELS / PIXELS_PER_MEGAPIXEL
    return requested_megapixels(effective.size_plan, capabilities.size_spec)


def _reported_cost(output: ProviderOutput) -> float | None:
    if output.usage is None:
        return None
    return output.usage.get("cost")
