from ..domain import EffectiveRequest, ModelCapabilities, ProviderError, ProviderOutput, Quality
from .openai_images import OpenAIImageRequest, OpenAIQuality, openai_client

OPENAI_API_BASE_URL = "https://api.openai.com/v1"
OPENAI_QUALITY_BY_QUALITY: dict[Quality, OpenAIQuality] = {
    Quality.AUTO: "auto",
    Quality.LOW: "low",
    Quality.MEDIUM: "medium",
    Quality.HIGH: "high",
}


class OpenAIImageProvider:
    """OpenAI Images on the user's own key. The quality knob stays open, unlike the credits
    engine. The SDK keeps its own connection pool, so client is not used."""

    name = "openai"

    def __init__(
        self,
        client: object,
        api_key: str | None,
        *,
        timeout_seconds: float,
        base_url: str = OPENAI_API_BASE_URL,
    ) -> None:
        if not api_key:
            raise ProviderError(self.name, "api key not configured")
        self._api_key = api_key
        self._base_url = base_url
        self._timeout_seconds = timeout_seconds

    async def generate(
        self, request: EffectiveRequest, capabilities: ModelCapabilities
    ) -> ProviderOutput:
        image_request = OpenAIImageRequest.from_effective(
            request, capabilities, model=request.model, quality=_quality(request)
        )
        async with openai_client(
            self._api_key, base_url=self._base_url, timeout_seconds=self._timeout_seconds
        ) as sdk:
            return await image_request.send(sdk, self.name)


def _quality(request: EffectiveRequest) -> OpenAIQuality:
    planned_quality = request.quality_plan.quality if request.quality_plan else None
    return OPENAI_QUALITY_BY_QUALITY[planned_quality or Quality.AUTO]
