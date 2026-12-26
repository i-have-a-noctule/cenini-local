import argparse
import asyncio
import logging
import sys
from typing import Any

import structlog
import uvicorn
from mcp.server.lowlevel import Server
from mcp.server.stdio import stdio_server

from .server import local_server
from .settings import LocalSettings

PROGRAM_NAME = "cenini-local"
LOOPBACK_HOST = "127.0.0.1"
DEFAULT_PORT = 8765
HTTP_PATH = "/mcp"


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(
        prog=PROGRAM_NAME,
        description="Cenini image generation on this computer, as an MCP server. "
        "It reads the provider keys from its env and saves images to CENINI_OUTPUT_DIR.",
    )
    parser.add_argument(
        "--http",
        action="store_true",
        help=f"serve streamable HTTP on {LOOPBACK_HOST} instead of stdio",
    )
    parser.add_argument("--port", type=int, default=DEFAULT_PORT, help="the HTTP port")
    arguments = parser.parse_args(argv)
    _log_to_stderr()
    asyncio.run(_serve(LocalSettings(), serve_http=arguments.http, port=arguments.port))


def _log_to_stderr() -> None:
    """stdout carries the MCP messages on stdio, so every log line goes to stderr."""
    structlog.configure(logger_factory=structlog.PrintLoggerFactory(file=sys.stderr))
    logging.basicConfig(stream=sys.stderr, level=logging.WARNING)


async def _serve(settings: LocalSettings, *, serve_http: bool, port: int) -> None:
    async with local_server(settings) as server:
        if serve_http:
            await _run_http(server, port)
        else:
            await _run_stdio(server)


async def _run_stdio(server: Server[Any]) -> None:
    async with stdio_server() as (read_stream, write_stream):
        await server.run(read_stream, write_stream, server.create_initialization_options())


async def _run_http(server: Server[Any], port: int) -> None:
    """Loopback only: the server holds the user's keys and has no authentication."""
    app = server.streamable_http_app(
        streamable_http_path=HTTP_PATH, stateless_http=True, json_response=True, host=LOOPBACK_HOST
    )
    config = uvicorn.Config(app, host=LOOPBACK_HOST, port=port, log_config=None)
    await uvicorn.Server(config).serve()


if __name__ == "__main__":
    main()
