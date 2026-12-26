"""The Tasks extension (io.modelcontextprotocol/tasks, 2026-07-28): a long tool call answers with
a task handle, and the host polls tasks/get. Only a client that declares the extension gets one."""

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any, Final, Literal, Protocol

import structlog
from mcp import types
from mcp.server.context import CallNext, HandlerResult, ServerRequestContext
from mcp.server.extension import Extension, MethodBinding
from pydantic import Field

from .elicitation import client_capabilities
from .ui import UI_EXTENSION_ID

TASKS_EXTENSION_ID: Final = "io.modelcontextprotocol/tasks"
TASK_ID_META_KEY: Final = "cenini/taskId"
"""Carries the task id from the tool handler to the interceptor; never reaches a client."""
POLL_INTERVAL_MS: Final = 2000

_logger = structlog.get_logger(__name__)

type TaskStatus = Literal["working", "completed", "cancelled"]


@dataclass(frozen=True)
class TaskView:
    status: TaskStatus
    created_at: str
    last_updated_at: str
    ttl_ms: int | None
    status_message: str | None = None
    result: Mapping[str, object] | None = None
    """The serialized tools/call result of a completed task."""


class TaskSource(Protocol):
    async def task(self, task_id: str) -> TaskView:
        """Raises MCPError(INVALID_PARAMS) for a task id it did not issue or that expired."""
        ...

    async def cancel(self, task_id: str) -> None: ...


class TaskIdParams(types.RequestParams):
    task_id: str = Field(alias="taskId")


class TasksExtension(Extension):
    identifier = TASKS_EXTENSION_ID

    def __init__(self, source: TaskSource) -> None:
        self._source = source

    def methods(self) -> Sequence[MethodBinding]:
        return (
            MethodBinding("tasks/get", TaskIdParams, self._get),
            MethodBinding("tasks/cancel", TaskIdParams, self._cancel),
        )

    async def intercept_tool_call(
        self,
        params: types.CallToolRequestParams,
        ctx: ServerRequestContext[Any, Any],
        call_next: CallNext,
    ) -> HandlerResult:
        handled = await call_next(ctx)
        task_id = _tagged_task_id(handled)
        if task_id is None or not isinstance(handled, types.CallToolResult):
            return handled
        untagged = _without_task_tag(handled)
        # A host with the UI extension renders the started reply as a live card; a task handle
        # would replace that reply, so the card would never show.
        wants_task = declares_extension(ctx, TASKS_EXTENSION_ID) and not declares_extension(
            ctx, UI_EXTENSION_ID
        )
        if not wants_task:
            return untagged
        try:
            view = await self._source.task(task_id)
        except Exception:
            # The tool already ran (and billed); its plain reply beats an error the host retries.
            _logger.warning("task_view_failed", exc_info=True)
            return untagged
        return created_task_result(task_id, view)

    async def _get(
        self, ctx: ServerRequestContext[Any, Any], params: TaskIdParams
    ) -> dict[str, Any]:
        view = await self._source.task(params.task_id)
        fields = task_fields(params.task_id, view)
        if view.result is not None:
            fields["result"] = dict(view.result)
        return {"resultType": "complete", **fields}

    async def _cancel(
        self, ctx: ServerRequestContext[Any, Any], params: TaskIdParams
    ) -> dict[str, Any]:
        await self._source.cancel(params.task_id)
        return {"resultType": "complete"}


def declares_extension(ctx: ServerRequestContext[Any, Any], extension_id: str) -> bool:
    """The per-request client capabilities of a 2026-07-28 request name the extension."""
    extensions = client_capabilities(ctx).get("extensions") or {}
    return isinstance(extensions, Mapping) and extension_id in extensions


def task_fields(task_id: str, view: TaskView) -> dict[str, Any]:
    fields: dict[str, Any] = {
        "taskId": task_id,
        "status": view.status,
        "createdAt": view.created_at,
        "lastUpdatedAt": view.last_updated_at,
        "ttlMs": view.ttl_ms,
        "pollIntervalMs": POLL_INTERVAL_MS,
    }
    if view.status_message is not None:
        fields["statusMessage"] = view.status_message
    return fields


def created_task_result(task_id: str, view: TaskView) -> dict[str, Any]:
    return {"resultType": "task", **task_fields(task_id, view)}


def _tagged_task_id(handled: HandlerResult) -> str | None:
    if not isinstance(handled, types.CallToolResult) or handled.meta is None:
        return None
    task_id = handled.meta.get(TASK_ID_META_KEY)
    return task_id if isinstance(task_id, str) else None


def _without_task_tag(handled: types.CallToolResult) -> types.CallToolResult:
    other_meta = {
        name: value for name, value in (handled.meta or {}).items() if name != TASK_ID_META_KEY
    }
    return handled.model_copy(update={"meta": other_meta or None})
