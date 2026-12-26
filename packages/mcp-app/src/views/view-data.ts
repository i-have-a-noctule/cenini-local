import { VIEW_NAMES, type AnyViewData, type ViewDataFor, type ViewName } from "./types";

const KNOWN_VIEWS: ReadonlySet<string> = new Set(VIEW_NAMES);

export function isViewData(content: unknown): content is AnyViewData {
  if (typeof content !== "object" || content === null) return false;
  const hasKnownView = "view" in content && typeof content.view === "string" && KNOWN_VIEWS.has(content.view);
  const hasToolPrefix = "tool_prefix" in content && typeof content.tool_prefix === "string";
  return hasKnownView && hasToolPrefix;
}

export function isViewOf<Name extends ViewName>(
  viewData: AnyViewData,
  expected: Name,
): viewData is ViewDataFor<Name> {
  return viewData.view === expected;
}
