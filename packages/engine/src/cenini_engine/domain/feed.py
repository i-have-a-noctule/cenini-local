from typing import Literal

EntryState = Literal["running", "completed", "failed"]

type ParamValue = str | int | float | bool | None

LETTER_COUNT = 26
FIRST_LETTER = ord("A")


def image_letter(sequence: int) -> str:
    """Mirror of imageLetter in packages/mcp-app: A to Z, then AA, AB."""
    letter = chr(FIRST_LETTER + sequence % LETTER_COUNT)
    if sequence < LETTER_COUNT:
        return letter
    return image_letter(sequence // LETTER_COUNT - 1) + letter
