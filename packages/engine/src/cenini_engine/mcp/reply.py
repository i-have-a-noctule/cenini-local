from collections.abc import Iterable, Mapping
from dataclasses import dataclass

import pydantic_core


@dataclass(frozen=True)
class ImageBlock:
    data: bytes
    format: str

    @property
    def mime_type(self) -> str:
        return f"image/{self.format}"


@dataclass(frozen=True)
class StructuredView:
    content: Mapping[str, object]


@dataclass(frozen=True)
class TaskOutput:
    """This call may answer as a task: a client that declares the Tasks extension gets a handle."""

    task_id: str


@dataclass(frozen=True)
class AskUser:
    """This delete needs the user's yes: a client with form elicitation shows the message."""

    message: str


@dataclass(frozen=True)
class ConfirmOutput:
    """An AskUser that core sealed for one user, tool and set of arguments."""

    message: str
    state: str


type ReplyBlock = str | ImageBlock
type HandlerOutput = ReplyBlock | StructuredView | TaskOutput | AskUser
type ToolOutput = HandlerOutput | Mapping[str, object]


@dataclass(frozen=True)
class ToolReply:
    blocks: tuple[ReplyBlock, ...]
    is_error: bool = False
    structured: Mapping[str, object] | None = None
    task: TaskOutput | None = None
    confirmation: ConfirmOutput | None = None

    @classmethod
    def failure(cls, text: str) -> "ToolReply":
        return cls(blocks=(text,), is_error=True)


# A Lambda reply is at most 6 MB, base64 adds a third, and the Gateway's RESPONSE interceptor
# event carries the reply together with the request body.
MAX_INLINE_IMAGE_BYTES = 2_000_000
IMAGE_OMITTED = "An image of {size} bytes is too large to inline; open its URL in the JSON text."


def within_inline_budget(blocks: Iterable[ReplyBlock]) -> list[ReplyBlock]:
    fitted_blocks: list[ReplyBlock] = []
    remaining_inline_bytes = MAX_INLINE_IMAGE_BYTES
    for block in blocks:
        if not isinstance(block, ImageBlock):
            fitted_blocks.append(block)
            continue
        image_bytes = len(block.data)
        if image_bytes > remaining_inline_bytes:
            fitted_blocks.append(IMAGE_OMITTED.format(size=image_bytes))
            continue
        remaining_inline_bytes -= image_bytes
        fitted_blocks.append(block)
    return fitted_blocks


def reply_blocks(outputs: Iterable[ToolOutput]) -> list[HandlerOutput]:
    return [
        output
        if isinstance(output, str | ImageBlock | StructuredView | TaskOutput | AskUser)
        else json_text(output)
        for output in outputs
    ]


def json_text(view: Mapping[str, object]) -> str:
    return pydantic_core.to_json(view, fallback=str, indent=2).decode()
