from ..domain import (
    EffectiveRequest,
    GenerationRequest,
    InputImage,
    ModelCapabilities,
    OutputFormat,
    ValidationError,
)
from ..domain.requests import RequestDefaults
from .size_solver import ExplicitFields, solve_quality, solve_size

MAX_IMAGES_PER_REQUEST = 4
TRANSPARENCY_FORMATS = (OutputFormat.PNG, OutputFormat.WEBP)
CONVERSION_SOURCE_ORDER = (OutputFormat.PNG, OutputFormat.WEBP, OutputFormat.JPEG)


def validate_scene(request: GenerationRequest) -> None:
    if not request.scene.strip():
        raise ValidationError("scene must not be empty")
    if request.n < 1:
        raise ValidationError(f"n must be >= 1, got {request.n}")
    if request.n > MAX_IMAGES_PER_REQUEST:
        raise ValidationError(f"n={request.n} exceeds the max of {MAX_IMAGES_PER_REQUEST}")


def validate_input_count(capabilities: ModelCapabilities, input_image_count: int) -> None:
    if input_image_count < capabilities.min_reference_images:
        raise ValidationError(
            f"{capabilities.model_id} requires at least "
            f"{capabilities.min_reference_images} input image(s)"
        )


def normalize(
    request: GenerationRequest,
    capabilities: ModelCapabilities,
    defaults: RequestDefaults,
    *,
    prompt: str,
    input_images: tuple[InputImage, ...],
    explicit_fields: ExplicitFields = frozenset(),
    cutout_planned: bool = False,
) -> EffectiveRequest:
    """cutout_planned: Cenini cuts the opaque images out afterwards, so a model without
    transparency is not reported as a downgrade."""
    downgrades: list[str] = []
    transparency = _resolve_transparency(
        request, capabilities, defaults, downgrades, cutout_planned
    )
    native_format, output_format = _resolve_output_format(
        request, capabilities, defaults, transparency, downgrades
    )
    quality = request.quality or defaults.quality
    size_plan, size_notes = solve_size(
        request.aspect_ratio or defaults.aspect_ratio,
        request.resolution or defaults.resolution,
        capabilities,
        explicit_fields,
    )
    quality_plan, quality_notes = solve_quality(quality, capabilities, explicit_fields)
    downgrades.extend(size_notes)
    downgrades.extend(quality_notes)
    seed = _resolve_seed(request, capabilities, downgrades)
    downgrades.extend(_forced_off_notes(capabilities, seed))
    fits_one_call = request.n <= capabilities.max_images_per_call
    return EffectiveRequest(
        base=request,
        model=capabilities.model_id,
        prompt=prompt,
        aspect_ratio=size_plan.aspect_ratio,
        resolution=size_plan.tier,
        quality=quality,
        transparency=transparency,
        native_format=native_format,
        output_format=output_format,
        call_count=1 if fits_one_call else request.n,
        images_per_call=request.n if fits_one_call else 1,
        input_images=input_images,
        seed=seed,
        downgrades=tuple(downgrades),
        size_plan=size_plan,
        quality_plan=quality_plan,
    )


def _resolve_seed(
    request: GenerationRequest,
    capabilities: ModelCapabilities,
    downgrades: list[str],
) -> int | None:
    seed = request.seed if capabilities.seed else None
    if request.seed is not None and seed is None:
        downgrades.append(f"{capabilities.model_id} does not take a seed; ignored")
    return seed


def _forced_off_notes(capabilities: ModelCapabilities, seed: int | None) -> tuple[str, ...]:
    model = capabilities.model_id
    rewrites_prompts = capabilities.prompt_enhance is not None
    stamps_watermark = capabilities.watermark is not None and capabilities.watermark.default_on
    notes: list[str] = []
    if seed is not None and rewrites_prompts:
        notes.append(f"prompt rewriting disabled on {model} for seed determinism")
    if stamps_watermark:
        notes.append(f"watermark disabled ({model} returns it on by default)")
    return tuple(notes)


def _resolve_transparency(
    request: GenerationRequest,
    capabilities: ModelCapabilities,
    defaults: RequestDefaults,
    downgrades: list[str],
    cutout_planned: bool,
) -> bool:
    if request.transparency is None:
        return defaults.transparency and capabilities.transparency
    if request.transparency and not capabilities.transparency:
        if not cutout_planned:
            downgrades.append(
                f"{capabilities.model_id} does not support transparency; generated opaque"
            )
        return False
    return request.transparency


def _resolve_output_format(
    request: GenerationRequest,
    capabilities: ModelCapabilities,
    defaults: RequestDefaults,
    transparency: bool,
    downgrades: list[str],
) -> tuple[OutputFormat | None, OutputFormat | None]:
    """Returns (format asked of the provider, format the agent receives). The agent gets the
    format it asked for: when the model cannot return it, Cenini converts after download."""
    target = request.output_format
    keeps_alpha = transparency or bool(request.transparency)
    if keeps_alpha and target is not None and target not in TRANSPARENCY_FORMATS:
        downgrades.append(f"transparency requires png/webp; forced {target} -> png")
        target = OutputFormat.PNG
    supported = capabilities.output_formats
    if not supported:
        return None, target
    preferred = target or defaults.output_format
    is_native = preferred in supported and (not transparency or preferred in TRANSPARENCY_FORMATS)
    if is_native:
        return preferred, target
    return _conversion_source(supported, transparency), target


def _conversion_source(supported: tuple[str, ...], transparency: bool) -> OutputFormat:
    """Lossless first, and never a format that drops the alpha the model draws."""
    usable = [
        candidate
        for candidate in CONVERSION_SOURCE_ORDER
        if candidate in supported and (not transparency or candidate in TRANSPARENCY_FORMATS)
    ]
    return usable[0] if usable else OutputFormat(supported[0])
