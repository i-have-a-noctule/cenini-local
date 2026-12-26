"""List queries read a time window of ULID sort keys, so the window bounds must hold every id
minted inside it, and ids must sort by time."""

from hypothesis import assume, given
from hypothesis import strategies as st

from cenini_engine.domain.ids import ulid_bounds

LARGEST_ULID_TIMESTAMP_MS = 2**48 - 1

instants = st.integers(min_value=0, max_value=LARGEST_ULID_TIMESTAMP_MS)


@given(instants, instants)
def test_every_id_of_an_earlier_millisecond_sorts_before_every_id_of_a_later_one(
    first: int, second: int
) -> None:
    assume(first != second)
    earlier, later = sorted((first, second))
    _, latest_id_of_earlier = ulid_bounds(earlier, earlier)
    earliest_id_of_later, _ = ulid_bounds(later, later)

    assert latest_id_of_earlier < earliest_id_of_later


@given(instants, instants, instants)
def test_the_bounds_of_a_window_hold_every_id_minted_inside_it(
    first: int, second: int, third: int
) -> None:
    start, inside, end = sorted((first, second, third))
    window_lower, window_upper = ulid_bounds(start, end)
    inside_lower, inside_upper = ulid_bounds(inside, inside)

    assert window_lower <= inside_lower
    assert inside_upper <= window_upper
