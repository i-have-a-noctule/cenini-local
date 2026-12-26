import hashlib
import re
from dataclasses import dataclass
from importlib.resources import files

import structlog

APP_RESOURCE_URI = "ui://cenini/app.html"
APP_RESOURCE_NAME = "Cenini"
APP_MIME_TYPE = "text/html;profile=mcp-app"
UI_EXTENSION_ID = "io.modelcontextprotocol/ui"
# The unversioned URI and the URI of any build. Hosts keep the tool list of an earlier build for a
# while and ask for its URI, so the server answers each of them with the current build.
ANY_APP_RESOURCE_URI = re.compile(r"ui://cenini/app(-[0-9a-f]{12})?\.html")
APP_HTML_FILE = "app.html"
MISSING_APP_HTML = (
    "<!doctype html><meta charset=utf-8><title>Cenini</title>"
    "<p>The Cenini view is not built. Run <code>pnpm mcp-app</code>.</p>"
)

_logger = structlog.get_logger(__name__)


@dataclass(frozen=True)
class ResourceCsp:
    resource_domains: tuple[str, ...]
    sandbox_domain: str | None = None
    connect_domains: tuple[str, ...] = ()

    def meta(self) -> dict[str, object]:
        csp = {"resourceDomains": list(self.resource_domains)}
        if self.connect_domains:
            csp["connectDomains"] = list(self.connect_domains)
        ui_meta: dict[str, object] = {"csp": csp, "prefersBorder": False}
        if self.sandbox_domain:
            ui_meta["domain"] = self.sandbox_domain
        return {"ui": ui_meta}


def app_resource_uri(app_html: str) -> str:
    """The URI of this build of the view. Hosts may cache a view by its URI, so each build gets its own."""
    digest = hashlib.sha256(app_html.encode()).hexdigest()[:12]
    return f"ui://cenini/app-{digest}.html"


def read_app_html(package: str = __package__) -> str:
    """The built card in the ui/ folder of package; the hosted server ships it in this one."""
    app_html = files(package).joinpath("ui", APP_HTML_FILE)
    if not app_html.is_file():
        _logger.warning("app_html_missing", file=APP_HTML_FILE)
        return MISSING_APP_HTML
    return app_html.read_text(encoding="utf-8")
