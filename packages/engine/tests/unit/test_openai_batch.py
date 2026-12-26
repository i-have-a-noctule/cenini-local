import base64
import json
import threading
from collections.abc import Iterator
from http.server import BaseHTTPRequestHandler, HTTPServer
from typing import Any, ClassVar

import pytest

from cenini_engine.domain import (
    AspectRatio,
    EffectiveRequest,
    GenerationRequest,
    InputImage,
    Quality,
    Resolution,
    SizePlan,
)
from cenini_engine.domain.catalog import load_catalog
from cenini_engine.providers.batch_ports import BatchLine
from cenini_engine.providers.openai_engine import OpenAIEngine

PNG_BYTES = b"\x89PNG\r\n\x1a\nfake"
REFERENCE_BYTES = b"\x89PNG\r\n\x1a\nreference"
ENGINE_MODEL = "gpt-image-2.5-flare"
BATCH_ID = "batch_1"
TIMEOUT_SECONDS = 5.0
OUTPUT_TOKENS = 1056


class _BatchApiStub(BaseHTTPRequestHandler):
    """The /v1/files and /v1/batches calls of one batch, with fixed output and error files."""

    uploaded_lines: ClassVar[list[dict[str, Any]]] = []
    created_batches: ClassVar[list[dict[str, Any]]] = []
    cancelled: ClassVar[list[str]] = []
    output_lines: ClassVar[list[dict[str, Any]]] = []
    error_lines: ClassVar[list[dict[str, Any]]] = []

    def do_POST(self) -> None:
        body = self.rfile.read(int(self.headers["Content-Length"]))
        if self.path == "/v1/files":
            _BatchApiStub.uploaded_lines = _jsonl_lines_of(body)
            self._reply(
                {
                    "id": "file_in",
                    "object": "file",
                    "bytes": len(body),
                    "created_at": 0,
                    "filename": "in.jsonl",
                    "purpose": "batch",
                    "status": "processed",
                }
            )
        elif self.path == "/v1/batches":
            _BatchApiStub.created_batches.append(json.loads(body))
            self._reply(_batch("validating"))
        else:
            _BatchApiStub.cancelled.append(self.path)
            self._reply(_batch("cancelling"))

    def do_GET(self) -> None:
        if self.path == "/v1/files/file_out/content":
            self._reply_text(_BatchApiStub.output_lines)
        elif self.path == "/v1/files/file_err/content":
            self._reply_text(_BatchApiStub.error_lines)
        else:
            self._reply(_batch("completed", output_file_id="file_out", error_file_id="file_err"))

    def _reply(self, document: dict[str, Any]) -> None:
        self._send(json.dumps(document).encode(), "application/json")

    def _reply_text(self, records: list[dict[str, Any]]) -> None:
        self._send("\n".join(json.dumps(record) for record in records).encode(), "text/plain")

    def _send(self, payload: bytes, content_type: str) -> None:
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def log_message(self, format: str, *args: object) -> None:
        return


def _jsonl_lines_of(multipart_body: bytes) -> list[dict[str, Any]]:
    text = multipart_body.decode(errors="replace")
    return [json.loads(line) for line in text.splitlines() if line.startswith('{"custom_id"')]


def _batch(status: str, **file_ids: str) -> dict[str, Any]:
    return {
        "id": BATCH_ID,
        "object": "batch",
        "endpoint": "/v1/images/generations",
        "input_file_id": "file_in",
        "completion_window": "24h",
        "status": status,
        "created_at": 0,
        **file_ids,
    }


def _success_line(key: str) -> dict[str, Any]:
    return {
        "custom_id": key,
        "response": {
            "status_code": 200,
            "body": {
                "created": 0,
                "output_format": "png",
                "data": [{"b64_json": base64.b64encode(PNG_BYTES).decode()}],
                "usage": {
                    "input_tokens": 40,
                    "output_tokens": OUTPUT_TOKENS,
                    "total_tokens": 40 + OUTPUT_TOKENS,
                    "input_tokens_details": {"image_tokens": 0, "text_tokens": 40},
                },
            },
        },
        "error": None,
    }


def _refused_line(key: str) -> dict[str, Any]:
    return {
        "custom_id": key,
        "response": {"status_code": 400, "body": {"error": {"code": "moderation_blocked"}}},
        "error": None,
    }


@pytest.fixture
def batch_api() -> Iterator[str]:
    _BatchApiStub.uploaded_lines = []
    _BatchApiStub.created_batches = []
    _BatchApiStub.cancelled = []
    server = HTTPServer(("127.0.0.1", 0), _BatchApiStub)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    yield f"http://127.0.0.1:{server.server_port}/v1"
    server.shutdown()


async def platform_key() -> str:
    return "sk-platform"


def engine(base_url: str) -> OpenAIEngine:
    return OpenAIEngine(
        provider_name="cenini",
        api_key=platform_key,
        model=ENGINE_MODEL,
        base_url=base_url,
        timeout_seconds=TIMEOUT_SECONDS,
    )


def line(key: str, references: tuple[InputImage, ...] = ()) -> BatchLine:
    request = EffectiveRequest(
        base=GenerationRequest(scene="a fox"),
        model="cenini-openai",
        prompt="a fox",
        aspect_ratio=AspectRatio("1:1"),
        resolution=Resolution("1K"),
        quality=Quality.MEDIUM,
        transparency=False,
        native_format=None,
        output_format=None,
        call_count=1,
        images_per_call=1,
        input_images=references,
        size_plan=SizePlan(
            aspect_ratio=AspectRatio("1:1"),
            tier=Resolution("1K"),
            width=1024,
            height=1024,
            native_tier=False,
        ),
        engine_model=ENGINE_MODEL,
    )
    return BatchLine(key, request, load_catalog().get("openai", ENGINE_MODEL))


REFERENCE = InputImage(b64=base64.b64encode(REFERENCE_BYTES).decode(), media_type="image/png")


async def test_an_edit_group_sends_its_references_as_data_urls_to_the_edits_endpoint(
    batch_api: str,
) -> None:
    lines = [line("job-a", (REFERENCE,)), line("job-b", (REFERENCE,))]

    handle = await engine(batch_api).submit_batch(lines)

    data_url = f"data:image/png;base64,{base64.b64encode(REFERENCE_BYTES).decode()}"
    assert handle is not None and handle.keys == ("job-a", "job-b")
    assert _BatchApiStub.created_batches[0]["endpoint"] == "/v1/images/edits"
    assert [sent["body"]["images"] for sent in _BatchApiStub.uploaded_lines] == [
        [{"image_url": data_url}],
        [{"image_url": data_url}],
    ]


async def test_a_group_that_mixes_generations_and_edits_is_not_batched(batch_api: str) -> None:
    lines = [line("job-a"), line("job-b", (REFERENCE,))]

    handle = await engine(batch_api).submit_batch(lines)

    assert handle is None
    assert _BatchApiStub.created_batches == []


async def test_a_finished_batch_gives_one_result_per_job_in_the_order_of_the_jobs(
    batch_api: str,
) -> None:
    openai_engine = engine(batch_api)
    handle = await openai_engine.submit_batch([line("job-a"), line("job-b"), line("job-c")])
    assert handle is not None
    _BatchApiStub.output_lines = [_success_line("job-c")]
    _BatchApiStub.error_lines = [_refused_line("job-a")]

    results = await openai_engine.collect_batch(handle)

    assert [result.key for result in results] == ["job-a", "job-b", "job-c"]
    assert results[0].error == "the OpenAI engine refused the request (moderation_blocked)"
    assert results[1].error == "the batch returned no line for this request"
    finished = results[2].output
    assert finished is not None
    assert (finished.images[0].data, finished.price_tier) == (PNG_BYTES, "batch")


async def test_a_batch_reports_done_once_the_vendor_completes_it(batch_api: str) -> None:
    openai_engine = engine(batch_api)
    handle = await openai_engine.submit_batch([line("job-a")])
    assert handle is not None

    state = await openai_engine.poll_batch(handle)

    assert state == "done"
