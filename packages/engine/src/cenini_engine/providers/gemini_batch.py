"""Gemini image batches: inline requests run by the Batch API at the batch price."""

import math
from collections.abc import Mapping, Sequence

from google import genai
from google.genai import types

from ..domain import ProviderError, ProviderOutput
from .batch_ports import BatchHandle, BatchLine, BatchLineResult, BatchState
from .gemini_content import generation_config, reference_parts, response_images, response_usage
from .reference_images import reference_bytes

INLINE_PAYLOAD_LIMIT_BYTES = 20 * 1024 * 1024
BASE64_BYTES_PER_BLOCK = 3
BASE64_CHARS_PER_BLOCK = 4
MISSING_LINE = "the batch returned no reply for this request"
EMPTY_LINE = "the Gemini engine returned no image"

BATCH_STATES: Mapping[types.JobState, BatchState] = {
    types.JobState.JOB_STATE_UNSPECIFIED: "pending",
    types.JobState.JOB_STATE_QUEUED: "pending",
    types.JobState.JOB_STATE_PENDING: "pending",
    types.JobState.JOB_STATE_RUNNING: "pending",
    types.JobState.JOB_STATE_PAUSED: "pending",
    types.JobState.JOB_STATE_UPDATING: "pending",
    types.JobState.JOB_STATE_SUCCEEDED: "done",
    types.JobState.JOB_STATE_PARTIALLY_SUCCEEDED: "done",
    types.JobState.JOB_STATE_FAILED: "failed",
    types.JobState.JOB_STATE_CANCELLING: "pending",
    types.JobState.JOB_STATE_CANCELLED: "cancelled",
    types.JobState.JOB_STATE_EXPIRED: "expired",
}


async def submit(
    sdk: genai.Client, model: str, provider_name: str, lines: Sequence[BatchLine]
) -> BatchHandle | None:
    """The Batch API takes at most 20 MB of inline requests; a larger group runs one by one."""
    if _inline_payload_bytes(lines) > INLINE_PAYLOAD_LIMIT_BYTES:
        return None
    job = await sdk.aio.batches.create(model=model, src=[_inline_request(line) for line in lines])
    if not job.name:
        raise ProviderError(provider_name, "the Gemini batch has no name")
    return BatchHandle(vendor="google", batch_id=job.name, keys=tuple(line.key for line in lines))


async def poll(sdk: genai.Client, handle: BatchHandle) -> BatchState:
    job = await sdk.aio.batches.get(name=handle.batch_id)
    return BATCH_STATES.get(job.state or types.JobState.JOB_STATE_UNSPECIFIED, "pending")


async def collect(
    sdk: genai.Client, model: str, provider_name: str, handle: BatchHandle
) -> list[BatchLineResult]:
    """Inline replies come back in the order of the requests."""
    job = await sdk.aio.batches.get(name=handle.batch_id)
    replies = list(job.dest.inlined_responses or []) if job.dest else []
    return [
        _line_result(
            key, replies[position] if position < len(replies) else None, model, provider_name
        )
        for position, key in enumerate(handle.keys)
    ]


async def cancel(sdk: genai.Client, handle: BatchHandle) -> None:
    await sdk.aio.batches.cancel(name=handle.batch_id)


def _inline_request(line: BatchLine) -> types.InlinedRequest:
    images = line.request.input_images[: line.capabilities.max_reference_images]
    parts = [types.Part.from_text(text=line.request.prompt), *reference_parts(images)]
    return types.InlinedRequest(
        contents=[types.Content(role="user", parts=parts)],
        config=generation_config(line.request),
    )


def _inline_payload_bytes(lines: Sequence[BatchLine]) -> int:
    """Inline image data travels base64-encoded, a third larger than its bytes."""
    return sum(
        len(line.request.prompt.encode())
        + sum(_base64_length(len(reference_bytes(image))) for image in line.request.input_images)
        for line in lines
    )


def _base64_length(byte_count: int) -> int:
    return BASE64_CHARS_PER_BLOCK * math.ceil(byte_count / BASE64_BYTES_PER_BLOCK)


def _line_result(
    key: str, reply: types.InlinedResponse | None, model: str, provider_name: str
) -> BatchLineResult:
    if reply is None:
        return BatchLineResult(key=key, output=None, error=MISSING_LINE)
    if reply.error is not None or reply.response is None:
        code = reply.error.code if reply.error else None
        return BatchLineResult(
            key=key, output=None, error=f"the Gemini engine refused the request ({code or 'error'})"
        )
    try:
        images = response_images(reply.response, provider_name)
    except ProviderError as error:
        return BatchLineResult(key=key, output=None, error=str(error))
    if not images:
        return BatchLineResult(key=key, output=None, error=EMPTY_LINE)
    output = ProviderOutput(
        images=images, model=model, usage=response_usage(reply.response), price_tier="batch"
    )
    return BatchLineResult(key=key, output=output, error=None)
