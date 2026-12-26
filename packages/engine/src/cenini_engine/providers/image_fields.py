from ..domain import ImageInputField, InputImage

MASK_ROLE = "mask"
CONTENT_ROLE = "content"
ROLE_ALIASES = {"edit": CONTENT_ROLE}


def image_field_values(
    fields: tuple[ImageInputField, ...], images: tuple[InputImage, ...]
) -> dict[str, object]:
    """Distribute images over a model's named image inputs: matching role first, then any
    reference field with room left, so no image is dropped while capacity remains."""
    reference_fields = [field for field in fields if field.role != MASK_ROLE]
    assigned: dict[str, list[str]] = {field.name: [] for field in reference_fields}
    leftovers: list[InputImage] = []
    for image in images:
        role = ROLE_ALIASES.get(image.role, image.role)
        target = next(
            (
                field
                for field in reference_fields
                if field.role == role and _has_room(field, assigned)
            ),
            None,
        )
        if target is None:
            leftovers.append(image)
            continue
        assigned[target.name].append(image.to_data_url())
    for image in leftovers:
        target = next((field for field in reference_fields if _has_room(field, assigned)), None)
        if target is not None:
            assigned[target.name].append(image.to_data_url())
    return {
        field.name: assigned[field.name] if field.accepts_list else assigned[field.name][0]
        for field in reference_fields
        if assigned[field.name]
    }


def _has_room(field: ImageInputField, assigned: dict[str, list[str]]) -> bool:
    capacity = field.max if field.accepts_list else 1
    return capacity is None or len(assigned[field.name]) < capacity
