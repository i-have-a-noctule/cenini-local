from collections.abc import Callable, Mapping
from math import ceil, floor, log, sqrt
from typing import Literal

from ..domain import (
    RESOLUTION_ORDER,
    AspectRatio,
    ModelCapabilities,
    PixelRules,
    Quality,
    QualityKnobs,
    QualityPlan,
    Resolution,
    SizePlan,
    SizeSpec,
    ValidationError,
    aspect_ratio_value,
    canonical_tier,
)
from ..domain.capabilities import SizeMode

SizeField = Literal["aspect_ratio", "resolution", "quality"]
ExplicitFields = frozenset[SizeField]

# The 2K/4K budgets are the 16:9-native panel sizes, not squares like the tiers below,
# so a 16:9 plan lands exactly on the 2560x1440 / 3840x2160 providers ship.
TIER_PIXEL_BUDGETS: Mapping[Resolution, int] = {
    Resolution.R512: 512 * 512,
    Resolution.R768: 768 * 768,
    Resolution.R1K: 1024 * 1024,
    Resolution.R1_5K: 1536 * 1536,
    Resolution.R2K: 2560 * 1440,
    Resolution.R4K: 3840 * 2160,
}
PIXEL_MULTIPLE = 16
SIZE_RATIO_TOLERANCE = 0.10
# A whitelist size counts as the requested ratio within 3%: Recraft lists 1344x768 for 16:9,
# and 4:3 and 5:4 (6.7% apart) must stay distinct.
WHITELIST_RATIO_TOLERANCE = 0.03
SIZE_SIDE_TOLERANCE = 0.10
TIER_PROBE_RATIOS = (1.0, 16 / 9, 9 / 16)
PREFLIGHT_HINT = "Call cenini___check_status to preflight."
QUALITY_RANK: Mapping[Quality, int] = {Quality.LOW: 0, Quality.MEDIUM: 1, Quality.HIGH: 2}


def pixels_for(aspect: AspectRatio, tier: Resolution) -> tuple[int, int]:
    budget = TIER_PIXEL_BUDGETS[tier]
    ratio = aspect_ratio_value(str(aspect))
    width = _snap_to_multiple(sqrt(budget * ratio))
    height = _snap_to_multiple(sqrt(budget / ratio))
    return width, height


def solve_size(
    aspect: AspectRatio,
    tier: Resolution,
    capabilities: ModelCapabilities,
    explicit_fields: ExplicitFields,
) -> tuple[SizePlan, tuple[str, ...]]:
    model = capabilities.model_id
    notes: list[str] = []
    spec = capabilities.size_spec
    if spec is None:
        return _solve_size_legacy(aspect, tier, capabilities, explicit_fields, notes)
    aspect = _resolve_aspect(aspect, spec.aspect_ratios, spec.pixel, model, explicit_fields, notes)
    if "whitelist" in spec.modes:
        return _solve_whitelist(aspect, tier, spec, model, explicit_fields, notes)
    if _takes_exact_pixels(spec.modes):
        return _solve_by_pixel_rules(aspect, tier, spec.pixel, model, explicit_fields, notes)
    return _solve_by_tiers(aspect, tier, spec, model, explicit_fields, notes)


def solve_quality(
    quality: Quality, capabilities: ModelCapabilities, explicit_fields: ExplicitFields
) -> tuple[QualityPlan, tuple[str, ...]]:
    knobs = capabilities.quality_knobs
    model = capabilities.model_id
    if knobs is None:
        return QualityPlan(quality, {}), ()
    if knobs.knob == "none":
        if "quality" in explicit_fields:
            raise ValidationError(
                f"{model} has no quality control; remove quality from the request."
            )
        return QualityPlan(None, {}), (f"{model} has no quality control; {quality} ignored",)
    if quality == Quality.AUTO:
        return QualityPlan(None, {}), ()

    ladder = _quality_ladder(knobs)
    requested_index = QUALITY_RANK[quality]
    if requested_index >= len(ladder) and "quality" not in explicit_fields:
        top = ladder[-1]
        return _quality_payload(knobs, quality, top), (
            f"quality {quality} unsupported by {model}; used {top}",
        )
    if requested_index >= len(ladder):
        supported = ", ".join(str(level) for level in ladder)
        raise ValidationError(
            f"{model} does not support quality {quality}; supported levels: {supported}. "
            f"{PREFLIGHT_HINT}"
        )
    return _quality_payload(knobs, quality, ladder[requested_index]), ()


def _takes_exact_pixels(modes: tuple[SizeMode, ...]) -> bool:
    tiered_modes = ("tiers", "resolution", "megapixels")
    return "pixels" in modes and not any(mode in modes for mode in tiered_modes)


def _solve_by_tiers(
    aspect: AspectRatio,
    tier: Resolution,
    spec: SizeSpec,
    model: str,
    explicit_fields: ExplicitFields,
    notes: list[str],
) -> tuple[SizePlan, tuple[str, ...]]:
    supported_tiers = _canonical_tiers(spec.tiers)
    tier = _resolve_tier(tier, supported_tiers, model, explicit_fields, notes)
    width, height = pixels_for(aspect, tier)
    return SizePlan(width, height, aspect, tier, native_tier=True), tuple(notes)


def _solve_by_pixel_rules(
    aspect: AspectRatio,
    tier: Resolution,
    pixel_rules: PixelRules | None,
    model: str,
    explicit_fields: ExplicitFields,
    notes: list[str],
) -> tuple[SizePlan, tuple[str, ...]]:
    if pixel_rules is None:
        width, height = pixels_for(aspect, tier)
        return SizePlan(width, height, aspect, tier, native_tier=False), tuple(notes)
    if _below_min_area(tier, pixel_rules):
        fitting_tiers = _tiers_within_rules(pixel_rules)
        if not fitting_tiers:
            raise ValidationError(
                f"{model} has no size tier inside its pixel limits "
                f"({_pixel_limits_text(pixel_rules)}). {PREFLIGHT_HINT}"
            )
        tier = _reconciled_tier(
            tier, fitting_tiers[0], aspect, pixel_rules, model, explicit_fields, notes
        )
    width, height = _snap_to_rules(*pixels_for(aspect, tier), pixel_rules)
    emitted_tier = classify_tier(width, height)
    if emitted_tier != tier:
        tier = _reconciled_tier(
            tier, emitted_tier, aspect, pixel_rules, model, explicit_fields, notes
        )
    return SizePlan(width, height, aspect, tier, native_tier=False), tuple(notes)


def _reconciled_tier(
    requested: Resolution,
    emitted: Resolution,
    aspect: AspectRatio,
    rules: PixelRules,
    model: str,
    explicit_fields: ExplicitFields,
    notes: list[str],
) -> Resolution:
    if "resolution" in explicit_fields:
        fitting = _tiers_within_rules(rules)
        raise ValidationError(
            f"{model} cannot emit {requested} at {aspect} (pixel limits: "
            f"{_pixel_limits_text(rules)}); supported: "
            f"{', '.join(str(value) for value in fitting)}. {PREFLIGHT_HINT}"
        )
    notes.append(f"resolution {requested} unsupported by {model} at {aspect}; used {emitted}")
    return emitted


def _below_min_area(tier: Resolution, rules: PixelRules) -> bool:
    return rules.min_area is not None and TIER_PIXEL_BUDGETS[tier] < rules.min_area


def _pixel_limits_text(rules: PixelRules) -> str:
    side_limits = f"sides {rules.min_side}-{rules.max_side}"
    if rules.min_area is None:
        return side_limits
    return f"{side_limits}, at least {rules.min_area} pixels"


def _solve_whitelist(
    aspect: AspectRatio,
    tier: Resolution,
    spec: SizeSpec,
    model: str,
    explicit_fields: ExplicitFields,
    notes: list[str],
) -> tuple[SizePlan, tuple[str, ...]]:
    entries = _whitelist_entries(spec.tiers)
    if not entries:
        width, height = pixels_for(aspect, tier)
        return SizePlan(width, height, aspect, tier, native_tier=False), tuple(notes)
    width, height = _nearest_whitelist_entry(aspect, pixels_for(aspect, tier), entries)
    emitted_tier = classify_tier(width, height)
    if emitted_tier != tier:
        supported = _whitelist_tier_classes(entries)
        if "resolution" in explicit_fields:
            raise ValidationError(
                f"{model} cannot emit {tier} at {aspect}; supported: "
                f"{', '.join(str(value) for value in supported)}. {PREFLIGHT_HINT}"
            )
        notes.append(f"resolution {tier} unsupported by {model} at {aspect}; used {emitted_tier}")
        tier = emitted_tier
    return SizePlan(width, height, aspect, tier, native_tier=False), tuple(notes)


def _whitelist_entries(tiers: tuple[str, ...]) -> tuple[tuple[int, int], ...]:
    entries = []
    for tier in tiers:
        sides = tier.lower().split("x")
        if len(sides) == 2 and sides[0].isdigit() and sides[1].isdigit():
            entries.append((int(sides[0]), int(sides[1])))
    return tuple(entries)


def _whitelist_tier_classes(
    entries: tuple[tuple[int, int], ...],
) -> tuple[Resolution, ...]:
    classes = {classify_tier(width, height) for width, height in entries}
    return tuple(value for value in RESOLUTION_ORDER if value in classes)


def _nearest_whitelist_entry(
    aspect: AspectRatio, target: tuple[int, int], entries: tuple[tuple[int, int], ...]
) -> tuple[int, int]:
    """The ratio comes first: a size of another ratio is never nearer than one of the asked ratio."""
    ratio = aspect_ratio_value(str(aspect))
    at_ratio = tuple(
        (width, height)
        for width, height in entries
        if abs(width / height / ratio - 1) <= WHITELIST_RATIO_TOLERANCE
    )
    candidates = at_ratio or entries
    return min(candidates, key=lambda entry: _relative_size_distance(entry, target))


def _relative_size_distance(entry: tuple[int, int], target: tuple[int, int]) -> float:
    entry_width, entry_height = entry
    target_width, target_height = target
    return ((entry_width - target_width) / target_width) ** 2 + (
        (entry_height - target_height) / target_height
    ) ** 2


def _solve_size_legacy(
    aspect: AspectRatio,
    tier: Resolution,
    capabilities: ModelCapabilities,
    explicit_fields: ExplicitFields,
    notes: list[str],
) -> tuple[SizePlan, tuple[str, ...]]:
    model = capabilities.model_id
    supported_ratios = capabilities.aspect_ratios
    supported_tiers = tuple(Resolution(value) for value in capabilities.resolutions)
    if not supported_ratios and not supported_tiers:
        width, height = pixels_for(aspect, tier)
        notes.append(f"size support unknown for {model}; sent {width}x{height}")
        return SizePlan(width, height, aspect, tier, native_tier=True), tuple(notes)
    aspect = _resolve_aspect(aspect, supported_ratios, None, model, explicit_fields, notes)
    tier = _resolve_tier(tier, supported_tiers, model, explicit_fields, notes)
    width, height = pixels_for(aspect, tier)
    return SizePlan(width, height, aspect, tier, native_tier=True), tuple(notes)


def _resolve_aspect(
    aspect: AspectRatio,
    supported: tuple[str, ...],
    pixel_rules: PixelRules | None,
    model: str,
    explicit_fields: ExplicitFields,
    notes: list[str],
) -> AspectRatio:
    if not supported:
        return _aspect_within_pixel_limits(aspect, pixel_rules, model, explicit_fields, notes)
    if str(aspect) in supported:
        return aspect
    if "aspect_ratio" in explicit_fields:
        raise ValidationError(
            f"{model} does not support aspect_ratio {aspect}; supported: "
            f"{', '.join(supported)}. {PREFLIGHT_HINT}"
        )
    snapped = _nearest_ratio(aspect, supported)
    notes.append(f"aspect_ratio {aspect} unsupported by {model}; used {snapped}")
    return AspectRatio(snapped)


def _aspect_within_pixel_limits(
    aspect: AspectRatio,
    pixel_rules: PixelRules | None,
    model: str,
    explicit_fields: ExplicitFields,
    notes: list[str],
) -> AspectRatio:
    ratio_range = pixel_rules.ratio_range if pixel_rules else None
    if ratio_range is None:
        return aspect
    ratio_value = aspect_ratio_value(str(aspect))
    minimum, maximum = ratio_range
    if minimum <= ratio_value <= maximum:
        return aspect
    clamped_ratio = min(max(ratio_value, minimum), maximum)
    return _aspect_for_ratio(aspect, clamped_ratio, model, explicit_fields, notes)


def _aspect_for_ratio(
    aspect: AspectRatio, ratio: float, model: str, explicit_fields: ExplicitFields, notes: list[str]
) -> AspectRatio:
    candidates = tuple(AspectRatio)
    snapped = min(
        candidates,
        key=lambda candidate: abs(log(aspect_ratio_value(str(candidate)) / ratio)),
    )
    if snapped == aspect:
        return snapped
    if "aspect_ratio" in explicit_fields:
        raise ValidationError(
            f"{model} only accepts ratios between its pixel limits; {aspect} is outside. "
            f"{PREFLIGHT_HINT}"
        )
    notes.append(f"aspect_ratio {aspect} outside {model} pixel limits; used {snapped}")
    return snapped


def _resolve_tier(
    tier: Resolution,
    supported: tuple[Resolution, ...],
    model: str,
    explicit_fields: ExplicitFields,
    notes: list[str],
) -> Resolution:
    if not supported or tier in supported:
        return tier
    if "resolution" in explicit_fields:
        raise ValidationError(
            f"{model} does not support resolution {tier}; supported: "
            f"{', '.join(str(value) for value in supported)}. {PREFLIGHT_HINT}"
        )
    snapped = _nearest_tier(tier, supported)
    notes.append(f"resolution {tier} unsupported by {model}; used {snapped}")
    return snapped


def _nearest_ratio(aspect: AspectRatio, supported: tuple[str, ...]) -> str:
    ratio_value = aspect_ratio_value(str(aspect))
    return min(
        supported, key=lambda candidate: abs(log(aspect_ratio_value(candidate) / ratio_value))
    )


def _nearest_tier(tier: Resolution, supported: tuple[Resolution, ...]) -> Resolution:
    ordered = [candidate for candidate in RESOLUTION_ORDER if candidate in supported]
    return min(
        ordered,
        key=lambda candidate: abs(RESOLUTION_ORDER.index(candidate) - RESOLUTION_ORDER.index(tier)),
    )


def _canonical_tiers(tiers: tuple[str, ...]) -> tuple[Resolution, ...]:
    canonical = []
    for tier in tiers:
        resolved = canonical_tier(tier) or _resolution_for_megapixels(tier)
        if resolved is not None:
            canonical.append(resolved)
    return tuple(dict.fromkeys(canonical))


def _resolution_for_megapixels(tier: str) -> Resolution | None:
    megapixels = tier.upper().removesuffix("MP").strip()
    try:
        area = float(megapixels) * 1_000_000
    except ValueError:
        return None
    return min(
        RESOLUTION_ORDER,
        key=lambda candidate: abs(TIER_PIXEL_BUDGETS[candidate] - area),
    )


def _snap_to_multiple(side: float) -> int:
    return max(PIXEL_MULTIPLE, round(side / PIXEL_MULTIPLE) * PIXEL_MULTIPLE)


def _snap_to_rules(width: int, height: int, rules: PixelRules) -> tuple[int, int]:
    """Sizes inside the model's side, step and area limits that keep the requested ratio. The
    ratio is long side over short side, so a portrait plan snaps like a landscape one and turns
    back at the end."""
    ratio = max(width, height) / min(width, height)
    long_side, short_side = _sides_on_step(max(width, height), ratio, rules, round)
    area = long_side * short_side
    if rules.max_area and area > rules.max_area:
        long_side, short_side = _sides_on_step(sqrt(rules.max_area * ratio), ratio, rules, floor)
        long_side = _long_side_within_area(long_side, short_side, rules, floor)
    elif rules.min_area and area < rules.min_area:
        long_side, short_side = _sides_on_step(sqrt(rules.min_area * ratio), ratio, rules, ceil)
        long_side = _long_side_within_area(long_side, short_side, rules, ceil)
    return (long_side, short_side) if width >= height else (short_side, long_side)


def _sides_on_step(
    long_target: float, ratio: float, rules: PixelRules, rounding: Callable[[float], int]
) -> tuple[int, int]:
    """The short side takes the rounding and the long side is the nearest step to short side x
    ratio. So the ratio stays within half a step of the long side: a floored long side gave a
    short side one whole step too small (1408x640 for 2:1 on a 64-pixel step). A short side
    raised to min_side takes the long side up with it."""
    short_side = _side_on_step(min(long_target, rules.max_side) / ratio, rules, rounding)
    long_side = _side_on_step(short_side * ratio, rules, round)
    return long_side, short_side


def _long_side_within_area(
    long_side: int, short_side: int, rules: PixelRules, rounding: Callable[[float], int]
) -> int:
    """The long side moves to the step on the safe side of the area limit when the nearest step
    crossed it: floor for max_area, ceiling for min_area."""
    limit = rules.max_area if rounding is floor else rules.min_area
    assert limit is not None
    crossed = (
        long_side * short_side > limit if rounding is floor else long_side * short_side < limit
    )
    if not crossed:
        return long_side
    return _side_on_step(limit / short_side, rules, rounding)


def _side_on_step(side: float, rules: PixelRules, rounding: Callable[[float], int]) -> int:
    multiple = max(rules.multiple_of, 1)
    on_step = rounding(side / multiple) * multiple
    return min(rules.max_side, max(rules.min_side, on_step))


def classify_tier(width: int, height: int) -> Resolution:
    return min(
        RESOLUTION_ORDER,
        key=lambda candidate: abs(TIER_PIXEL_BUDGETS[candidate] - width * height),
    )


def _tiers_within_rules(rules: PixelRules) -> tuple[Resolution, ...]:
    fitting = []
    for candidate in RESOLUTION_ORDER:
        budget = TIER_PIXEL_BUDGETS[candidate]
        within_area_limits = (rules.min_area is None or budget >= rules.min_area) and (
            rules.max_area is None or budget <= rules.max_area
        )
        fits_any_ratio = any(
            rules.min_side <= sqrt(budget * ratio) <= rules.max_side
            and rules.min_side <= sqrt(budget / ratio) <= rules.max_side
            for ratio in TIER_PROBE_RATIOS
        )
        if within_area_limits and fits_any_ratio:
            fitting.append(candidate)
    return tuple(fitting)


def _quality_ladder(knobs: QualityKnobs) -> tuple[str | int, ...]:
    if knobs.knob == "enum":
        return tuple(knobs.values)
    if knobs.knob == "steps":
        return tuple(knobs.steps or ())
    return tuple(knobs.modes)


def _quality_payload(knobs: QualityKnobs, quality: Quality, level: str | int) -> QualityPlan:
    if knobs.knob == "steps":
        return QualityPlan(quality, {"num_inference_steps": level})
    if knobs.knob == "enum":
        return QualityPlan(quality, {"quality": str(level)})
    param = knobs.param or "mode"
    return QualityPlan(quality, {param: str(level)})
