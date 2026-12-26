from collections.abc import Awaitable, Callable

type ApiKeySupplier = Callable[[], Awaitable[str]]
"""Reads an API key when a call needs it; raises ConfigurationError when none is configured."""
