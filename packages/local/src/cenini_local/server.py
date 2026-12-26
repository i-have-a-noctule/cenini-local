from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Any

import structlog
from cenini_engine.domain.catalog import load_catalog
from cenini_engine.mcp.server import CeniniServer
from cenini_engine.mcp.ui import ResourceCsp, read_app_html
from cenini_engine.pipeline.runner import ProviderRunner
from cenini_engine.providers.http_client import build_http_client
from mcp.server.lowlevel import Server

from .files import ImageFiles
from .generate import LocalGenerator
from .jobs import LocalJobs
from .providers import GENERATION_TIMEOUT_SECONDS, configured_providers
from .settings import LocalSettings
from .tools import TOOL_PREFIX, LocalTools, local_tool_catalog

MAX_CONCURRENT_CALLS = 4
RETRY_MAX_ATTEMPTS = 3
BREAKER_FAILURE_THRESHOLD = 5
BREAKER_RESET_SECONDS = 60.0
NO_CDN_DOMAINS = ResourceCsp(resource_domains=())

_logger = structlog.get_logger(__name__)


@asynccontextmanager
async def local_server(settings: LocalSettings) -> AsyncIterator[Server[Any]]:
    """The MCP server with the three agent tools and the card; the card gets its images as
    inline thumbnails, so its CSP names no image origin."""
    async with build_http_client(GENERATION_TIMEOUT_SECONDS) as client:
        providers = configured_providers(settings, client)
        provider_names = tuple(providers)
        default_provider = _ready_default_provider(settings.cenini_default_provider, provider_names)
        catalog = load_catalog()
        generator = LocalGenerator(
            providers=providers,
            catalog=catalog,
            runner=ProviderRunner(
                max_concurrency=MAX_CONCURRENT_CALLS,
                retry_max_attempts=RETRY_MAX_ATTEMPTS,
                breaker_threshold=BREAKER_FAILURE_THRESHOLD,
                breaker_reset_seconds=BREAKER_RESET_SECONDS,
            ),
            client=client,
            files=ImageFiles(settings.output_dir),
            default_provider=default_provider,
        )
        tools = LocalTools(
            generator=generator,
            jobs=LocalJobs(generator.generate_one),
            catalog=catalog,
            provider_names=provider_names,
            default_provider=default_provider,
            output_dir=settings.output_dir,
            client=client,
        )
        yield CeniniServer(
            tools,
            catalog=local_tool_catalog(provider_names, default_provider),
            tool_prefix=TOOL_PREFIX,
            ui_html=read_app_html(__package__),
            csp=NO_CDN_DOMAINS,
        ).server()


def _ready_default_provider(
    asked_provider: str | None, provider_names: tuple[str, ...]
) -> str | None:
    """CENINI_DEFAULT_PROVIDER counts only when that provider has a key."""
    if asked_provider is None or asked_provider in provider_names:
        return asked_provider
    _logger.warning("default_provider_has_no_key", provider=asked_provider)
    return None
