import "./fonts.css";
import "./theme.css";
import "./kit/canvas.css";

import type { App, McpUiDisplayMode, McpUiTheme, McpUiToolResultNotification } from "@modelcontextprotocol/ext-apps";
import { useApp } from "@modelcontextprotocol/ext-apps/react";
import { StrictMode, useCallback, useEffect, useState, type CSSProperties } from "react";
import { createRoot } from "react-dom/client";

import {
  displayOf,
  HostProvider,
  INLINE_ONLY,
  renderedToolNameOf,
  toolResultText,
  viewDataInText,
  type DisplayContext,
} from "./host";
import { Wait } from "./kit/marks";
import { CutoutView } from "./views/cutout/cutout-view";
import { GenerationsSkeleton, GenerationsView } from "./views/generations";
import { BoxesView, BoxView, StylesView, StyleView } from "./views/library";
import { NO_PLANNED_IMAGES, plannedImagesOf, type PlannedImage } from "./views/planned-images";
import { Receipt } from "./views/receipt";
import type { AnyViewData } from "./views/types";
import { isViewData } from "./views/view-data";

const APP_INFO = { name: "Cenini", version: "0.1.0" };
const LIGHT_SCHEME_QUERY = "(prefers-color-scheme: light)";
const DISPLAY_MODES: McpUiDisplayMode[] = ["inline", "fullscreen"];
const GENERATE_IMAGE_TOOL = "generate_image";

type ToolOutcome =
  | { kind: "waiting" }
  | { kind: "cancelled" }
  | { kind: "view"; viewData: AnyViewData; isReplayed: boolean }
  | { kind: "no_view"; errorText: string | null };

function CeniniApp() {
  const [outcome, setOutcome] = useState<ToolOutcome>({ kind: "waiting" });
  const [planned, setPlanned] = useState<readonly PlannedImage[]>(NO_PLANNED_IMAGES);
  const [theme, setTheme] = useState<McpUiTheme>(preferredTheme);
  const [display, setDisplay] = useState<DisplayContext>(INLINE_ONLY);
  const [teardown] = useState(() => new AbortController());
  const changeDisplayMode = useCallback(
    (mode: McpUiDisplayMode) => setDisplay((current) => (current.mode === mode ? current : { ...current, mode })),
    [],
  );

  const { app, error } = useApp({
    appInfo: APP_INFO,
    capabilities: { availableDisplayModes: DISPLAY_MODES },
    onAppCreated: (created) => {
      created.addEventListener("toolinput", (toolInput) => setPlanned(plannedImagesOf(toolInput.arguments)));
      created.addEventListener("toolresult", (toolResult) => setOutcome(outcomeOf(toolResult)));
      created.addEventListener("toolcancelled", () => setOutcome(cancelledWhileWaiting));
      created.addEventListener("hostcontextchanged", (context) => {
        if (context.theme) setTheme(context.theme);
        setDisplay((current) => displayOf(context, current));
      });
      created.onteardown = () => {
        teardown.abort();
        return {};
      };
    },
  });

  useEffect(() => {
    const hostContext = app?.getHostContext();
    if (!hostContext) return;
    if (hostContext.theme) setTheme(hostContext.theme);
    setDisplay((current) => displayOf(hostContext, current));
  }, [app]);

  return (
    <div className="cx" data-theme={theme} data-display-mode={display.mode} style={safeAreaPadding(display)}>
      <AppBody
        app={app}
        connectError={error}
        outcome={outcome}
        planned={planned}
        teardownSignal={teardown.signal}
        display={display}
        onDisplayModeChange={changeDisplayMode}
      />
    </div>
  );
}

type AppBodyProps = {
  app: App | null;
  connectError: Error | null;
  outcome: ToolOutcome;
  planned: readonly PlannedImage[];
  teardownSignal: AbortSignal;
  display: DisplayContext;
  onDisplayModeChange: (mode: McpUiDisplayMode) => void;
};

function AppBody({ app, connectError, outcome, planned, teardownSignal, display, onDisplayModeChange }: AppBodyProps) {
  if (connectError) return <p className="cx-state fallback">Cenini could not connect to the chat.</p>;
  if (!app) return <Loading />;
  if (outcome.kind === "waiting") return isGenerateImageCard(app) ? <GenerationsSkeleton planned={planned} /> : <Loading />;
  if (outcome.kind === "cancelled") return <p className="cx-state fallback">The tool call was cancelled.</p>;
  if (outcome.kind === "no_view") return <NoView errorText={outcome.errorText} />;
  return (
    <HostProvider
      app={app}
      toolPrefix={outcome.viewData.tool_prefix}
      teardownSignal={teardownSignal}
      display={display}
      onDisplayModeChange={onDisplayModeChange}
    >
      <ViewFor viewData={outcome.viewData} isReplayed={outcome.isReplayed} planned={planned} />
    </HostProvider>
  );
}

type ViewForProps = { viewData: AnyViewData; isReplayed: boolean; planned: readonly PlannedImage[] };

function ViewFor({ viewData, isReplayed, planned }: ViewForProps) {
  switch (viewData.view) {
    case "generations":
      return <GenerationsView initial={viewData} planned={planned} />;
    case "boxes":
      return <BoxesView initial={viewData} />;
    case "box":
      return <BoxView initial={viewData} />;
    case "styles":
      return <StylesView initial={viewData} />;
    case "style":
      return <StyleView initial={viewData} />;
    case "cutout":
      return <CutoutView initial={viewData} isReplayed={isReplayed} />;
    case "receipt":
      return <Receipt receiptView={viewData} />;
  }
}

function Loading() {
  return (
    <div className="cx-state hatch" aria-busy="true">
      <Wait label="Loading" />
    </div>
  );
}

function NoView({ errorText }: { errorText: string | null }) {
  if (errorText) {
    return (
      <p className="cx-state" role="alert">
        <span className="err">{errorText}</span>
      </p>
    );
  }
  return <p className="cx-state fallback">This reply has no view here. Its text is in the chat.</p>;
}

function outcomeOf(toolResult: McpUiToolResultNotification["params"]): ToolOutcome {
  if (isViewData(toolResult.structuredContent)) {
    return { kind: "view", viewData: toolResult.structuredContent, isReplayed: false };
  }
  if (toolResult.isError) return { kind: "no_view", errorText: toolResultText(toolResult.content) };
  const replayedViewData = viewDataInText(toolResult.content);
  if (replayedViewData) return { kind: "view", viewData: replayedViewData, isReplayed: true };
  return { kind: "no_view", errorText: null };
}

function isGenerateImageCard(app: App): boolean {
  return renderedToolNameOf(app)?.endsWith(GENERATE_IMAGE_TOOL) ?? false;
}

function cancelledWhileWaiting(current: ToolOutcome): ToolOutcome {
  return current.kind === "waiting" ? { kind: "cancelled" } : current;
}

function safeAreaPadding({ mode, safeAreaInsets }: DisplayContext): CSSProperties | undefined {
  if (mode !== "fullscreen" || !safeAreaInsets) return undefined;
  const { top, right, bottom, left } = safeAreaInsets;
  return { padding: `${top}px ${right}px ${bottom}px ${left}px` };
}

function preferredTheme(): McpUiTheme {
  return window.matchMedia(LIGHT_SCHEME_QUERY).matches ? "light" : "dark";
}

const rootElement = document.getElementById("root");
if (rootElement) {
  createRoot(rootElement).render(
    <StrictMode>
      <CeniniApp />
    </StrictMode>,
  );
}
