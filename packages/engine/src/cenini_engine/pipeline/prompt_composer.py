from collections.abc import Mapping
from dataclasses import dataclass, replace
from typing import Protocol

from ..domain import InputImage, ModelCapabilities, ReferenceUsage, ValidationError

DESCRIBED_STATUS = "ready"
PENDING_STATUS = "pending"
DEFAULT_ROLE_HINT = "use as a style, palette and composition reference"
DESCRIPTION_FIELDS = ("style", "subject", "composition", "palette", "lighting", "medium", "mood")
SECTION_SEPARATOR = "\n\n"
# A flat background lets the bg-remover's flood fill cut out most images without the model.
PLAIN_BACKGROUND_HINT = (
    "Isolated subject on a plain, solid, evenly lit background with no shadow on the ground."
)


class StyleReference(Protocol):
    """A stored style reference image: attached as an image when a slot is free, else sent as
    its text description once that description is ready."""

    @property
    def description(self) -> Mapping[str, object] | None: ...

    @property
    def description_status(self) -> str: ...


@dataclass(frozen=True)
class ComposedRequest[ReferenceT: StyleReference]:
    prompt: str
    agent_images: tuple[InputImage, ...]
    image_references: tuple[ReferenceT, ...]
    text_references: tuple[ReferenceT, ...]
    downgrades: tuple[str, ...]
    reference_usage: ReferenceUsage


def compose[ReferenceT: StyleReference](
    scene: str,
    description: str,
    references: tuple[ReferenceT, ...],
    agent_images: tuple[InputImage, ...],
    capabilities: ModelCapabilities,
    *,
    plain_background: bool = False,
) -> ComposedRequest[ReferenceT]:
    _reject_agent_overflow(agent_images, capabilities)
    free_slots = capabilities.max_reference_images - len(agent_images)
    as_images = references[:free_slots]
    overflow = references[free_slots:]
    as_text = tuple(reference for reference in overflow if _is_described(reference))
    skipped = tuple(reference for reference in overflow if not _is_described(reference))

    sections = [scene.strip()]
    if description.strip():
        sections.append("## Style\n" + description.strip())
    reference_lines = _reference_lines(agent_images, as_images, as_text)
    if reference_lines:
        sections.append("## References\n" + "\n".join(reference_lines))
    if plain_background:
        sections.append(PLAIN_BACKGROUND_HINT)

    return ComposedRequest(
        prompt=SECTION_SEPARATOR.join(sections),
        agent_images=tuple(replace(image, role="edit") for image in agent_images),
        image_references=as_images,
        text_references=as_text,
        downgrades=_downgrades(capabilities, as_text, skipped),
        reference_usage=ReferenceUsage(
            as_images=len(as_images),
            as_text=len(as_text),
            agent_images=len(agent_images),
        ),
    )


def _reject_agent_overflow(
    agent_images: tuple[InputImage, ...], capabilities: ModelCapabilities
) -> None:
    if len(agent_images) <= capabilities.max_reference_images:
        return
    if not capabilities.accepts_images:
        raise ValidationError(f"{capabilities.model_id} does not accept input images")
    raise ValidationError(
        f"{capabilities.model_id} accepts at most {capabilities.max_reference_images} "
        f"input image(s); got {len(agent_images)}"
    )


def _is_described(reference: StyleReference) -> bool:
    return reference.description is not None and reference.description_status == DESCRIBED_STATUS


def _reference_lines(
    agent_images: tuple[InputImage, ...],
    as_images: tuple[StyleReference, ...],
    as_text: tuple[StyleReference, ...],
) -> list[str]:
    lines = [f"Input image {index}: edit target." for index in range(1, len(agent_images) + 1)]
    lines += [
        f"Reference {number} (attached image {len(agent_images) + number}): {DEFAULT_ROLE_HINT}."
        for number in range(1, len(as_images) + 1)
    ]
    lines += [
        f"Reference {len(as_images) + number} (description): "
        f"{render_description(reference.description or {})}"
        for number, reference in enumerate(as_text, start=1)
    ]
    return lines


def render_description(description: Mapping[str, object]) -> str:
    parts = []
    for field_name in DESCRIPTION_FIELDS:
        field_value = description.get(field_name)
        if isinstance(field_value, list):
            field_value = ", ".join(str(entry) for entry in field_value)
        if field_value:
            parts.append(f"{field_name.capitalize()}: {str(field_value).rstrip('.')}")
    return "; ".join(parts) + "."


def _downgrades(
    capabilities: ModelCapabilities,
    as_text: tuple[StyleReference, ...],
    skipped: tuple[StyleReference, ...],
) -> tuple[str, ...]:
    notes = []
    if as_text and not capabilities.accepts_images:
        notes.append(f"model does not accept image input; {len(as_text)} reference(s) sent as text")
    elif as_text:
        notes.append(
            f"{len(as_text)} reference(s) sent as text descriptions "
            f"(model accepts {capabilities.max_reference_images} image(s))"
        )
    pending = sum(1 for reference in skipped if reference.description_status == PENDING_STATUS)
    unusable = len(skipped) - pending
    if pending:
        notes.append(f"{pending} reference(s) skipped: still being analyzed")
    if unusable:
        notes.append(f"{unusable} reference(s) skipped: no usable description")
    return tuple(notes)
