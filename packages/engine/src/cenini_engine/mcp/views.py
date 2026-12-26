from typing import Literal, NotRequired, TypedDict

from ..domain.feed import EntryState, ParamValue


class CardCapabilities(TypedDict):
    """The card actions this server supports: boxes, styles and save_image."""

    boxes: bool
    styles: bool
    save: bool


class GenerationImageView(TypedDict):
    index: int
    width: int | None
    height: int | None
    media_type: str
    thumb_url: str | None
    url: str | None
    path: str | None
    """The absolute file path of the original on this computer; set by the local server only."""
    saved: bool
    ref: NotRequired[str]
    """The string every Cenini image argument takes for this image; hosted server only."""


class GenerationStyleView(TypedDict):
    slug: str
    name: str


class GenerationEntryView(TypedDict):
    job_id: str
    state: EntryState
    created_at_ms: int
    elapsed_seconds: float
    scene: str
    description: str
    style: GenerationStyleView | None
    provider: str | None
    model: str | None
    params: dict[str, ParamValue]
    generation_id: str | None
    duration_seconds: float | None
    downgrades: list[str]
    error: str | None
    images: list[GenerationImageView]
    sequence: int | None


class GenerationsAppView(TypedDict):
    view: Literal["generations"]
    tool_prefix: str
    session: str
    now_ms: int
    capabilities: CardCapabilities
    entries: list[GenerationEntryView]


class GenerationStartedAppView(TypedDict):
    view: Literal["generations"]
    tool_prefix: str
    session: str
    batch_id: str
    job_ids: list[str]
    first_sequence: int
    capabilities: CardCapabilities
    status_url: NotRequired[str]
    """A signed, short-lived link to status/<batch_id>.json; hosted server only."""
