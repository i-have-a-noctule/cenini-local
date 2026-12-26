from collections.abc import Iterable, Sequence
from difflib import get_close_matches

ALLOWED_CAP = 12
MAX_SUGGESTIONS = 3
SIMILARITY_CUTOFF = 0.5


def close_matches(value: str, candidates: Iterable[str]) -> list[str]:
    """Up to three candidates spelled like value, best first. A model id also matches on its
    last path part, so "flux2-pro" finds "fal-ai/flux-2-pro"."""
    candidates_by_key: dict[str, list[str]] = {}
    for candidate in candidates:
        for key in {candidate.lower(), candidate.rsplit("/", 1)[-1].lower()}:
            candidates_by_key.setdefault(key, []).append(candidate)
    matched_keys = get_close_matches(
        value.lower(), candidates_by_key, n=MAX_SUGGESTIONS, cutoff=SIMILARITY_CUTOFF
    )
    matched = dict.fromkeys(
        candidate for key in matched_keys for candidate in candidates_by_key[key]
    )
    return list(matched)[:MAX_SUGGESTIONS]


def allowed_list(values: Sequence[str], cap: int = ALLOWED_CAP) -> str:
    shown = ", ".join(values[:cap])
    hidden_count = len(values) - cap
    return f"{shown} (+{hidden_count} more)" if hidden_count > 0 else shown


def lookup_failure(
    failure: str,
    value: str,
    candidates: Sequence[str],
    *,
    listing_label: str,
    next_step: str,
    list_with_matches: bool = True,
) -> str:
    """The four-line message of an unknown name: what failed, the valid values (capped),
    the close matches and what to call next. Lines with nothing to say are left out."""
    matches = close_matches(value, candidates)
    lines = [failure]
    if candidates and (list_with_matches or not matches):
        lines.append(f"{listing_label}: {allowed_list(candidates)}.")
    if matches:
        lines.append(f"Did you mean: {', '.join(matches)}?")
    lines.append(next_step)
    return "\n".join(lines)
