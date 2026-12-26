import os
import time

CROCKFORD_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"

ULID_LENGTH = 26

BITS_PER_CHARACTER = 5

RANDOMNESS_BITS = 80

RANDOMNESS_BYTES = RANDOMNESS_BITS // 8

MAX_RANDOMNESS = (1 << RANDOMNESS_BITS) - 1


def new_ulid() -> str:
    return _encode(now_ms(), int.from_bytes(os.urandom(RANDOMNESS_BYTES), "big"))


def ulid_bounds(from_ms: int, to_ms: int) -> tuple[str, str]:
    """Inclusive bounds covering every ULID minted between the two instants."""
    return _encode(from_ms, 0), _encode(to_ms, MAX_RANDOMNESS)


def _encode(timestamp_ms: int, randomness: int) -> str:
    packed = (timestamp_ms << RANDOMNESS_BITS) | randomness
    highest_shift = (ULID_LENGTH - 1) * BITS_PER_CHARACTER
    return "".join(
        CROCKFORD_ALPHABET[(packed >> shift) & 0b11111]
        for shift in range(highest_shift, -1, -BITS_PER_CHARACTER)
    )


def now_ms() -> int:
    return time.time_ns() // 1_000_000
