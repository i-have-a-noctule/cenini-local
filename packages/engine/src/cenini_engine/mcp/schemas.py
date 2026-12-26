from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

GATEWAY_INSTRUCTIONS_MAX_CHARS = 2048

type PropertyType = Literal["string", "integer", "number", "boolean", "array", "object"]


class _CatalogModel(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")


class ToolItemsSchema(_CatalogModel):
    type: PropertyType
    properties: tuple["ToolPropertySchema", ...] | None = None


class ToolPropertySchema(_CatalogModel):
    """The Gateway tool schema subset: no enum, default, anyOf or null type."""

    name: str
    type: PropertyType
    description: str | None = None
    required: bool = False
    items: ToolItemsSchema | None = None
    properties: tuple["ToolPropertySchema", ...] | None = None


ToolItemsSchema.model_rebuild()


class ToolInputSchema(_CatalogModel):
    type: Literal["object"]
    properties: tuple[ToolPropertySchema, ...]


type ToolVisibility = Literal["model", "app"]


class ToolUi(_CatalogModel):
    resource_uri: str = Field(pattern=r"^ui://")
    visibility: tuple[ToolVisibility, ...] = ("model", "app")


class ToolSchema(_CatalogModel):
    name: str
    description: str
    input_schema: ToolInputSchema
    ui: ToolUi | None = None
    file_params: tuple[str, ...] = ()
    """Arguments a ChatGPT host fills with a file the user attached (openai/fileParams)."""


class ToolCatalog(_CatalogModel):
    instructions: str = Field(max_length=GATEWAY_INSTRUCTIONS_MAX_CHARS)
    tools: tuple[ToolSchema, ...]
