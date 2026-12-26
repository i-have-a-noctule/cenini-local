"""OpenAI image batches: one JSONL file of Images API calls, run by /v1/batches at the batch price."""

import base64
import json
from collections.abc import Mapping, Sequence
from typing import Any, Literal

from openai import AsyncOpenAI
from openai.types import ImagesResponse
from pydantic import ValidationError

from ..domain import ProviderImage, ProviderOutput
from .batch_ports import BatchHandle, BatchLine, BatchLineResult, BatchState
from .openai_images import DEFAULT_OUTPUT_FORMAT, OpenAIImageRequest, OpenAIQuality, response_usage

BatchEndpoint = Literal["/v1/images/generations", "/v1/images/edits"]
GENERATIONS_ENDPOINT: BatchEndpoint = "/v1/images/generations"
EDITS_ENDPOINT: BatchEndpoint = "/v1/images/edits"
COMPLETION_WINDOW: Literal["24h"] = "24h"
BATCH_FILE_NAME = "cenini-images.jsonl"
SUCCESS_STATUS = 200
LINE_FAILED = "the batch line failed"
MALFORMED_LINE = "the batch line was malformed"
MISSING_LINE = "the batch returned no line for this request"

BATCH_STATES: Mapping[str, BatchState] = {
    "validating": "pending",
    "in_progress": "pending",
    "finalizing": "pending",
    "completed": "done",
    "failed": "failed",
    "cancelling": "pending",
    "cancelled": "cancelled",
    "expired": "expired",
}


async def submit(
    sdk: AsyncOpenAI, model: str, quality: OpenAIQuality, lines: Sequence[BatchLine]
) -> BatchHandle | None:
    """One batch takes one endpoint, so a group that mixes generations and edits runs one by one."""
    image_requests = [
        OpenAIImageRequest.from_effective(
            line.request, line.capabilities, model=model, quality=quality
        )
        for line in lines
    ]
    endpoints = {_endpoint(image_request) for image_request in image_requests}
    if len(endpoints) != 1:
        return None
    endpoint = endpoints.pop()
    jsonl = "\n".join(
        _line_json(line.key, endpoint, image_request)
        for line, image_request in zip(lines, image_requests, strict=True)
    )
    uploaded = await sdk.files.create(file=(BATCH_FILE_NAME, jsonl.encode()), purpose="batch")
    batch = await sdk.batches.create(
        input_file_id=uploaded.id, endpoint=endpoint, completion_window=COMPLETION_WINDOW
    )
    return BatchHandle(vendor="openai", batch_id=batch.id, keys=tuple(line.key for line in lines))


async def poll(sdk: AsyncOpenAI, handle: BatchHandle) -> BatchState:
    batch = await sdk.batches.retrieve(handle.batch_id)
    return BATCH_STATES[batch.status]


async def collect(sdk: AsyncOpenAI, model: str, handle: BatchHandle) -> list[BatchLineResult]:
    batch = await sdk.batches.retrieve(handle.batch_id)
    finished_lines = {
        **await _file_lines(sdk, batch.error_file_id),
        **await _file_lines(sdk, batch.output_file_id),
    }
    return [_line_result(key, finished_lines.get(key), model) for key in handle.keys]


async def cancel(sdk: AsyncOpenAI, handle: BatchHandle) -> None:
    await sdk.batches.cancel(handle.batch_id)


def _endpoint(image_request: OpenAIImageRequest) -> BatchEndpoint:
    return EDITS_ENDPOINT if image_request.reference_files else GENERATIONS_ENDPOINT


def _line_json(key: str, endpoint: BatchEndpoint, image_request: OpenAIImageRequest) -> str:
    return json.dumps(
        {"custom_id": key, "method": "POST", "url": endpoint, "body": _body(image_request)}
    )


def _body(image_request: OpenAIImageRequest) -> dict[str, object]:
    """A batch line is JSON, so reference images travel as data URLs: an uploaded file_id fails
    batch edits with a 401 (open OpenAI community report)."""
    body: dict[str, object] = {
        "model": image_request.model,
        "prompt": image_request.prompt,
        "size": image_request.size,
        "quality": image_request.quality,
        "n": image_request.image_count,
        "output_format": image_request.output_format,
        "background": image_request.background,
    }
    if image_request.reference_files:
        body["images"] = [
            {"image_url": f"data:{media_type};base64,{base64.b64encode(data).decode()}"}
            for _, data, media_type in image_request.reference_files
        ]
    return body


async def _file_lines(sdk: AsyncOpenAI, file_id: str | None) -> dict[str, dict[str, Any]]:
    if not file_id:
        return {}
    content = await sdk.files.content(file_id)
    records = (json.loads(raw_line) for raw_line in content.text.splitlines() if raw_line.strip())
    return {record["custom_id"]: record for record in records}


def _line_result(key: str, record: dict[str, Any] | None, model: str) -> BatchLineResult:
    if record is None:
        return BatchLineResult(key=key, output=None, error=MISSING_LINE)
    response = record.get("response") or {}
    is_success = response.get("status_code") == SUCCESS_STATUS and not record.get("error")
    if not is_success:
        return BatchLineResult(key=key, output=None, error=_line_error(record))
    try:
        images_response = ImagesResponse.model_validate(response.get("body") or {})
    except ValidationError:
        return BatchLineResult(key=key, output=None, error=MALFORMED_LINE)
    images = _images(images_response)
    if not images:
        return BatchLineResult(key=key, output=None, error=LINE_FAILED)
    output = ProviderOutput(
        images=images, model=model, usage=response_usage(images_response), price_tier="batch"
    )
    return BatchLineResult(key=key, output=output, error=None)


def _images(response: ImagesResponse) -> tuple[ProviderImage, ...]:
    """A batch line can carry a URL instead of base64 (one unverified report), so both count."""
    media_type = f"image/{response.output_format or DEFAULT_OUTPUT_FORMAT}"
    return tuple(
        ProviderImage(
            data=base64.b64decode(image.b64_json) if image.b64_json else None,
            url=None if image.b64_json else image.url,
            media_type=media_type,
        )
        for image in response.data or ()
        if image.b64_json or image.url
    )


def _line_error(record: dict[str, Any]) -> str:
    """Only the error code reaches the agent, as on the direct call."""
    body_error = ((record.get("response") or {}).get("body") or {}).get("error") or {}
    line_error = record.get("error") or {}
    code = body_error.get("code") or line_error.get("code") or body_error.get("type")
    return f"the OpenAI engine refused the request ({code or 'request refused'})"
