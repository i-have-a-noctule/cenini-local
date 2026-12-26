from enum import StrEnum


class OutputFormat(StrEnum):
    PNG = "png"
    JPEG = "jpeg"
    WEBP = "webp"


class Quality(StrEnum):
    AUTO = "auto"
    LOW = "low"
    MEDIUM = "medium"
    HIGH = "high"


class Resolution(StrEnum):
    R512 = "512"
    R768 = "768"
    R1K = "1K"
    R1_5K = "1.5K"
    R2K = "2K"
    R4K = "4K"


# Lowest to highest. AUTO ranks above HIGH because the provider may pick high.
QUALITY_ORDER: tuple[Quality, ...] = (Quality.LOW, Quality.MEDIUM, Quality.HIGH, Quality.AUTO)
RESOLUTION_ORDER: tuple[Resolution, ...] = tuple(Resolution)


class AspectRatio(StrEnum):
    A1_1 = "1:1"
    A16_9 = "16:9"
    A9_16 = "9:16"
    A4_3 = "4:3"
    A3_4 = "3:4"
    A3_2 = "3:2"
    A2_3 = "2:3"
    A4_5 = "4:5"
    A5_4 = "5:4"
    A21_9 = "21:9"
    A9_21 = "9:21"
    A2_1 = "2:1"
    A1_2 = "1:2"


def aspect_ratio_value(aspect: str) -> float:
    width, height = (float(side) for side in aspect.split(":"))
    return width / height


class Visibility(StrEnum):
    PUBLIC = "public"
    PRIVATE = "private"


class JobState(StrEnum):
    PENDING = "pending"
    RUNNING = "running"
    COMPLETED = "completed"
    FAILED = "failed"
    CANCELLED = "cancelled"


TIER_ALIASES: dict[str, str] = {"0.5K": "512"}
TIER_SUFFIXES: tuple[str, ...] = ("SQ", "MP")


def canonical_tier(tier: str) -> Resolution | None:
    """Maps a provider tier spelling to the canonical Resolution, or None when the
    value is not a size tier (match_input_image, custom, optimize_for_*)."""
    value = tier.strip().upper()
    for suffix in TIER_SUFFIXES:
        value = value.removesuffix(suffix)
    if not value:
        return None
    value = TIER_ALIASES.get(value, value)
    if value.endswith("K") or value.isdigit():
        try:
            return Resolution(value)
        except ValueError:
            return None
    return None


def provider_tier(tier: Resolution, provider_tiers: tuple[str, ...]) -> str:
    for candidate in provider_tiers:
        if canonical_tier(candidate) is tier:
            return candidate
    return str(tier)
