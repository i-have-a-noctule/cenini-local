EXTENSION_BY_MEDIA_TYPE = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/webp": "webp",
}

DEFAULT_EXTENSION = "png"
DEFAULT_MEDIA_TYPE = "image/png"
_MEDIA_TYPE_BY_EXTENSION = {
    extension: media_type for media_type, extension in EXTENSION_BY_MEDIA_TYPE.items()
}


def extension_for(media_type: str) -> str:
    return EXTENSION_BY_MEDIA_TYPE.get(media_type, DEFAULT_EXTENSION)


def media_type_of(extension: str) -> str:
    return _MEDIA_TYPE_BY_EXTENSION.get(extension, DEFAULT_MEDIA_TYPE)
