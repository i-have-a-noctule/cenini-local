"""Form elicitation over the 2026-07-28 input-required flow: the tool answers with a form, the
host asks the user and retries the call with the answer and the echoed request state."""

from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any, Final

from mcp import types
from mcp.server.context import ServerRequestContext
from mcp_types import CLIENT_CAPABILITIES_META_KEY

from .reply import ConfirmOutput

CONFIRM_KEY: Final = "confirm"
CONFIRM_FIELD: Final = "ok"
CONFIRM_SCHEMA: Final[Mapping[str, object]] = {
    "type": "object",
    # Never put a boolean in "required": Claude then refuses the form. A missing value means no.
    "properties": {
        CONFIRM_FIELD: {"type": "boolean", "title": "Confirm", "default": False},
    },
}


@dataclass(frozen=True)
class ClientFeatures:
    can_ask_user: bool = False


NO_CLIENT_FEATURES: Final = ClientFeatures()


@dataclass(frozen=True)
class ConfirmationAnswer:
    state: str
    accepted: bool


def client_capabilities(ctx: ServerRequestContext[Any, Any]) -> Mapping[str, Any]:
    """The per-request client capabilities of a 2026-07-28 request; empty for older clients."""
    request_meta = (ctx.params or {}).get("_meta") or {}
    capabilities = request_meta.get(CLIENT_CAPABILITIES_META_KEY)
    return capabilities if isinstance(capabilities, Mapping) else {}


def declares_form_elicitation(ctx: ServerRequestContext[Any, Any]) -> bool:
    """An empty elicitation capability means form, as in 2025-06-18."""
    elicitation = client_capabilities(ctx).get("elicitation")
    if not isinstance(elicitation, Mapping):
        return False
    return "form" in elicitation or not elicitation


def confirm_request(confirmation: ConfirmOutput) -> types.InputRequiredResult:
    form = types.ElicitRequestFormParams(
        message=confirmation.message, requested_schema=dict(CONFIRM_SCHEMA)
    )
    return types.InputRequiredResult(
        input_requests={CONFIRM_KEY: types.ElicitRequest(params=form)},
        request_state=confirmation.state,
    )


def confirmation_answer(params: types.CallToolRequestParams) -> ConfirmationAnswer | None:
    """Accept with ok true is a yes; decline, cancel or a missing value is a no."""
    if params.request_state is None:
        return None
    response = (params.input_responses or {}).get(CONFIRM_KEY)
    is_accepted = (
        isinstance(response, types.ElicitResult)
        and response.action == "accept"
        and (response.content or {}).get(CONFIRM_FIELD) is True
    )
    return ConfirmationAnswer(params.request_state, is_accepted)
