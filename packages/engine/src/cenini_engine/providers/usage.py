from collections.abc import Mapping

USAGE_ALIASES = {
    "total_input_tokens": "input_tokens",
    "prompt_tokens": "input_tokens",
    "total_output_image_tokens": "output_image_tokens",
}
MODALITY_FIELD = "modality"
TOKEN_COUNT_FIELD = "token_count"


def numeric_usage(raw_usage: object) -> dict[str, float]:
    """The numeric fields of a provider's usage block, under Cenini's names."""
    if not isinstance(raw_usage, Mapping):
        return {}
    return {
        USAGE_ALIASES.get(str(name), str(name)): float(amount)
        for name, amount in raw_usage.items()
        if _is_number(amount)
    }


def tokens_by_modality(details: object) -> dict[str, float]:
    """Gemini splits a token count into a list of {modality, token_count} entries."""
    if not isinstance(details, list):
        return {}
    totals: dict[str, float] = {}
    for entry in details:
        if not isinstance(entry, Mapping) or not _is_number(entry.get(TOKEN_COUNT_FIELD)):
            continue
        modality = str(entry.get(MODALITY_FIELD))
        totals[modality] = totals.get(modality, 0.0) + float(entry[TOKEN_COUNT_FIELD])
    return totals


def _is_number(amount: object) -> bool:
    return isinstance(amount, (int, float)) and not isinstance(amount, bool)
