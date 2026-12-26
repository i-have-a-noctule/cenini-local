import base64
from collections.abc import Awaitable, Callable, Mapping
from typing import Any, Protocol
from uuid import uuid4

import structlog
from mcp import types
from mcp.server import apply_extensions
from mcp.server.caching import CacheableMethod, CacheHint
from mcp.server.context import ServerRequestContext
from mcp.server.lowlevel import Server
from mcp.shared.exceptions import MCPError
from mcp_types import INVALID_PARAMS

from ..domain import ImageMcpError
from .elicitation import (
    ClientFeatures,
    ConfirmationAnswer,
    confirm_request,
    confirmation_answer,
    declares_form_elicitation,
)
from .errors import ToolFailure
from .reply import ImageBlock, ReplyBlock, ToolReply, within_inline_budget
from .schemas import (
    ToolCatalog,
    ToolItemsSchema,
    ToolPropertySchema,
    ToolSchema,
)
from .tasks import TASK_ID_META_KEY, TasksExtension, TaskSource
from .ui import (
    ANY_APP_RESOURCE_URI,
    APP_MIME_TYPE,
    APP_RESOURCE_NAME,
    UI_EXTENSION_ID,
    ResourceCsp,
    app_resource_uri,
)

SERVER_NAME = "cenini"
OPENAI_FILE_PARAMS_KEY = "openai/fileParams"
INTERNAL_FAILURE = "The tool failed unexpectedly. Retry, or report request {request_id}."
CACHE_TTL_MS = 15 * 60 * 1000
# The tool list and the card hold no user data. A deploy changes them, so clients refresh in 15 min.
CACHE_HINTS: Mapping[CacheableMethod, CacheHint] = {
    "tools/list": CacheHint(ttl_ms=CACHE_TTL_MS, scope="public"),
    "resources/list": CacheHint(ttl_ms=CACHE_TTL_MS, scope="public"),
    "resources/read": CacheHint(ttl_ms=CACHE_TTL_MS, scope="public"),
}

type InterceptorStandIn = Callable[
    [ServerRequestContext[Any], dict[str, object]], Awaitable[dict[str, object]]
]

_logger = structlog.get_logger(__name__)


class ToolCaller(Protocol):
    async def call(
        self,
        tool_name: str,
        arguments: Mapping[str, object],
        *,
        client: ClientFeatures = ...,
        answer: ConfirmationAnswer | None = None,
    ) -> ToolReply: ...


class CeniniServer:
    def __init__(
        self,
        dispatcher: ToolCaller,
        *,
        catalog: ToolCatalog,
        tool_prefix: str,
        ui_html: str,
        csp: ResourceCsp,
        interceptor_stand_in: InterceptorStandIn | None = None,
        request_id: str | None = None,
        task_source: TaskSource | None = None,
        output_schemas: Mapping[str, Mapping[str, Any]] | None = None,
    ) -> None:
        self._dispatcher = dispatcher
        self._catalog = catalog
        self._tool_prefix = tool_prefix
        self._ui_html = ui_html
        self._app_uri = app_resource_uri(ui_html)
        self._csp = csp
        self._interceptor_stand_in = interceptor_stand_in
        self._request_id = request_id
        self._task_source = task_source
        self._output_schemas = output_schemas or {}

    def server(self) -> Server[Any]:
        server: Server[Any] = Server(
            SERVER_NAME,
            instructions=self._catalog.instructions,
            cache_hints=CACHE_HINTS,
            on_list_tools=self.list_tools,
            on_call_tool=self.call_tool,
            on_list_resources=self.list_resources,
            on_list_resource_templates=self.list_resource_templates,
            on_read_resource=self.read_resource,
        )
        server.extensions[UI_EXTENSION_ID] = {}
        if self._task_source is not None:
            apply_extensions(server, [TasksExtension(self._task_source)])
        return server

    async def list_tools(
        self,
        request_context: ServerRequestContext[Any],
        params: types.PaginatedRequestParams | None,
    ) -> types.ListToolsResult:
        tools = [
            mcp_tool(tool, self._tool_prefix, self._app_uri, self._output_schemas.get(tool.name))
            for tool in self._catalog.tools
        ]
        return types.ListToolsResult(tools=tools)

    async def call_tool(
        self, request_context: ServerRequestContext[Any], params: types.CallToolRequestParams
    ) -> types.CallToolResult | types.InputRequiredResult:
        client = ClientFeatures(can_ask_user=declares_form_elicitation(request_context))
        try:
            reply = await self._tool_reply(request_context, params, client)
        except MCPError:
            raise
        except Exception:
            request_id = self._request_id or uuid4().hex
            _logger.exception("tool_failed", tool=params.name, request_id=request_id)
            reply = ToolReply.failure(INTERNAL_FAILURE.format(request_id=request_id))
        if reply.confirmation is not None and client.can_ask_user:
            return confirm_request(reply.confirmation)
        return call_result(reply)

    async def _tool_reply(
        self,
        request_context: ServerRequestContext[Any],
        params: types.CallToolRequestParams,
        client: ClientFeatures,
    ) -> ToolReply:
        arguments = dict(params.arguments or {})
        if self._interceptor_stand_in is not None:
            try:
                arguments = await self._interceptor_stand_in(request_context, arguments)
            except (ToolFailure, ImageMcpError) as failure:
                return ToolReply.failure(str(failure))
        return await self._dispatcher.call(
            params.name, arguments, client=client, answer=confirmation_answer(params)
        )

    async def list_resources(
        self,
        request_context: ServerRequestContext[Any],
        params: types.PaginatedRequestParams | None,
    ) -> types.ListResourcesResult:
        app_resource = types.Resource(
            uri=self._app_uri,
            name=APP_RESOURCE_NAME,
            mime_type=APP_MIME_TYPE,
            meta=self._csp.meta(),
        )
        return types.ListResourcesResult(resources=[app_resource])

    async def list_resource_templates(
        self,
        request_context: ServerRequestContext[Any],
        params: types.PaginatedRequestParams | None,
    ) -> types.ListResourceTemplatesResult:
        # AgentCore Gateway lists the templates of every MCP target that serves resources,
        # and refuses the target when the method is missing. Cenini has none.
        return types.ListResourceTemplatesResult(resource_templates=[])

    async def read_resource(
        self, request_context: ServerRequestContext[Any], params: types.ReadResourceRequestParams
    ) -> types.ReadResourceResult:
        uri = str(params.uri)
        if not ANY_APP_RESOURCE_URI.fullmatch(uri):
            raise MCPError(INVALID_PARAMS, f"unknown resource {params.uri}")
        contents = types.TextResourceContents(
            uri=uri, mime_type=APP_MIME_TYPE, text=self._ui_html, meta=self._csp.meta()
        )
        return types.ReadResourceResult(contents=[contents])


def mcp_tool(
    tool: ToolSchema,
    tool_prefix: str,
    app_uri: str,
    output_schema: Mapping[str, Any] | None = None,
) -> types.Tool:
    tool_meta: dict[str, object] = {}
    if tool.ui is not None:
        tool_meta["ui"] = {"resourceUri": app_uri, "visibility": list(tool.ui.visibility)}
    if tool.file_params:
        tool_meta[OPENAI_FILE_PARAMS_KEY] = list(tool.file_params)
    return types.Tool(
        name=f"{tool_prefix}{tool.name}",
        description=tool.description,
        input_schema=_json_schema(tool.input_schema.properties),
        output_schema=dict(output_schema) if output_schema is not None else None,
        meta=tool_meta or None,
    )


def call_result(reply: ToolReply) -> types.CallToolResult:
    structured_content = dict(reply.structured) if reply.structured is not None else None
    task_meta = {TASK_ID_META_KEY: reply.task.task_id} if reply.task is not None else None
    return types.CallToolResult(
        content=[_content_item(block) for block in within_inline_budget(reply.blocks)],
        structured_content=structured_content,
        is_error=reply.is_error,
        meta=task_meta,
    )


def _json_schema(properties: tuple[ToolPropertySchema, ...]) -> dict[str, Any]:
    return {
        "type": "object",
        "properties": {
            property_schema.name: _property_schema(property_schema)
            for property_schema in properties
        },
        "required": [
            property_schema.name for property_schema in properties if property_schema.required
        ],
    }


def _property_schema(property_schema: ToolPropertySchema) -> dict[str, Any]:
    json_schema: dict[str, Any] = {"type": property_schema.type}
    if property_schema.description:
        json_schema["description"] = property_schema.description
    if property_schema.items:
        json_schema["items"] = _items_schema(property_schema.items)
    if property_schema.properties is not None:
        json_schema.update(_json_schema(property_schema.properties))
    return json_schema


def _items_schema(items: ToolItemsSchema) -> dict[str, Any]:
    if items.properties is None:
        return {"type": items.type}
    return {**_json_schema(items.properties), "type": items.type}


def _content_item(block: ReplyBlock) -> types.TextContent | types.ImageContent:
    if isinstance(block, ImageBlock):
        image_base64 = base64.b64encode(block.data).decode()
        return types.ImageContent(type="image", data=image_base64, mime_type=block.mime_type)
    return types.TextContent(type="text", text=block)
