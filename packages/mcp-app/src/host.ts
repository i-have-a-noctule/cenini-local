import type { App, McpUiDisplayMode, McpUiHostContext } from "@modelcontextprotocol/ext-apps";
import { createContext, createElement, useContext, useMemo, type ReactNode } from "react";

import { CeniniToolError, HostRefusedError, MissingHostProviderError, MissingViewDataError } from "./errors";
import type { AnyViewData, ViewDataFor, ViewName } from "./views/types";
import { isViewData, isViewOf } from "./views/view-data";

const GATEWAY_SEPARATOR = "___";
const TOOL_FAILED_TEXT = "The tool failed.";

export type ToolArguments = Record<string, unknown>;

export type ToolContent = Awaited<ReturnType<App["callServerTool"]>>["content"];

export type SafeAreaInsets = NonNullable<McpUiHostContext["safeAreaInsets"]>;

export type DisplayContext = {
  mode: McpUiDisplayMode;
  available: readonly McpUiDisplayMode[];
  safeAreaInsets: SafeAreaInsets | null;
};

export const INLINE_ONLY: DisplayContext = { mode: "inline", available: ["inline"], safeAreaInsets: null };

export type CeniniHost = {
  callCenini<Name extends ViewName>(tool: string, args: ToolArguments, expected: Name): Promise<ViewDataFor<Name>>;
  openLink(url: string): Promise<void>;
  tellAgent(text: string): Promise<void>;
  askAgent(text: string): Promise<void>;
  isFullscreen: boolean;
  canFullscreen: boolean;
  toggleFullscreen(): Promise<void>;
  toolPrefix: string;
  teardownSignal: AbortSignal;
};

export const HostContext = createContext<CeniniHost | null>(null);

export function useHost(): CeniniHost {
  const host = useContext(HostContext);
  if (!host) throw new MissingHostProviderError();
  return host;
}

type HostProviderProps = {
  app: App;
  toolPrefix: string;
  teardownSignal: AbortSignal;
  display: DisplayContext;
  onDisplayModeChange: (mode: McpUiDisplayMode) => void;
  children: ReactNode;
};

export function HostProvider({ app, toolPrefix, teardownSignal, display, onDisplayModeChange, children }: HostProviderProps) {
  const host = useMemo<CeniniHost>(() => {
    const prefix = prefixFromHost(app) ?? toolPrefix;
    const isFullscreen = display.mode === "fullscreen";
    return {
      callCenini: (tool, args, expected) => callCeniniTool(app, `${prefix}${tool}`, args, expected),
      openLink: (url) => openHostLink(app, url),
      tellAgent: (text) => updateAgentContext(app, text),
      askAgent: (text) => sendUserMessage(app, text),
      isFullscreen,
      canFullscreen: display.available.includes("fullscreen"),
      toggleFullscreen: async () => {
        const granted = await app.requestDisplayMode({ mode: isFullscreen ? "inline" : "fullscreen" });
        onDisplayModeChange(granted.mode);
      },
      toolPrefix: prefix,
      teardownSignal,
    };
  }, [app, toolPrefix, teardownSignal, display, onDisplayModeChange]);
  return createElement(HostContext.Provider, { value: host }, children);
}

/** hostcontextchanged sends only the fields that changed, so each one falls back to the current value. */
export function displayOf(context: McpUiHostContext, current: DisplayContext): DisplayContext {
  const next: DisplayContext = {
    mode: context.displayMode ?? current.mode,
    available: context.availableDisplayModes ?? current.available,
    safeAreaInsets: context.safeAreaInsets ?? current.safeAreaInsets,
  };
  return isSameDisplay(next, current) ? current : next;
}

/** Keeps the host object stable when a context change leaves the display alone, so polls keep their pace. */
function isSameDisplay(next: DisplayContext, current: DisplayContext): boolean {
  const isSameMode = next.mode === current.mode;
  const isSameAvailable = next.available.join() === current.available.join();
  const isSameInsets = JSON.stringify(next.safeAreaInsets) === JSON.stringify(current.safeAreaInsets);
  return isSameMode && isSameAvailable && isSameInsets;
}

/** The tool name the host rendered this card for, with any gateway prefix the host added. */
export function renderedToolNameOf(app: App): string | null {
  return app.getHostContext()?.toolInfo?.tool.name ?? null;
}

function prefixFromHost(app: App): string | null {
  const renderedToolName = renderedToolNameOf(app);
  if (!renderedToolName) return null;
  const separatorAt = renderedToolName.lastIndexOf(GATEWAY_SEPARATOR);
  if (separatorAt < 0) return null;
  return renderedToolName.slice(0, separatorAt + GATEWAY_SEPARATOR.length);
}

async function callCeniniTool<Name extends ViewName>(
  app: App,
  toolName: string,
  args: ToolArguments,
  expected: Name,
): Promise<ViewDataFor<Name>> {
  const toolResult = await app.callServerTool({ name: toolName, arguments: args });
  if (toolResult.isError) throw new CeniniToolError(toolResultText(toolResult.content), toolName);
  const viewData = toolResult.structuredContent;
  const isExpectedView = isViewData(viewData) && isViewOf(viewData, expected);
  if (!isExpectedView) throw new MissingViewDataError(toolName);
  return viewData;
}

export function toolResultText(content: ToolContent): string {
  const textBlock = content.find((block) => block.type === "text");
  return textBlock?.type === "text" ? textBlock.text : TOOL_FAILED_TEXT;
}

/** A reopened Claude session replays the result as text only, and the Claude CLI saved the view JSON in that text. */
export function viewDataInText(content: ToolContent): AnyViewData | null {
  for (const block of content) {
    if (block.type !== "text") continue;
    const parsed = parsedJson(block.text);
    if (isViewData(parsed)) return parsed;
  }
  return null;
}

function parsedJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function failureText(error: unknown): string {
  return error instanceof Error ? error.message : TOOL_FAILED_TEXT;
}

async function openHostLink(app: App, url: string): Promise<void> {
  const response = await app.openLink({ url });
  if (response.isError) throw new HostRefusedError("open_link");
}

async function updateAgentContext(app: App, text: string): Promise<void> {
  await app.updateModelContext({ content: [{ type: "text", text }] });
}

async function sendUserMessage(app: App, text: string): Promise<void> {
  const response = await app.sendMessage({ role: "user", content: [{ type: "text", text }] });
  if (response.isError) throw new HostRefusedError("send_message");
}
