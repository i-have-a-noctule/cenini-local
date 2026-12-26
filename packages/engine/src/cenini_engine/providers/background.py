from ..domain import EffectiveRequest

TRANSPARENT_BACKGROUND = "transparent"
OPAQUE_BACKGROUND = "opaque"


def background_value(request: EffectiveRequest) -> str:
    return TRANSPARENT_BACKGROUND if request.transparency else OPAQUE_BACKGROUND
