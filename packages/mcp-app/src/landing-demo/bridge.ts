/*
 * The messages between the landing's example chat and each embedded card. The landing keeps a copy of
 * these types in apps/web/src/app/_components/chat-demo-protocol.ts: change both together.
 */

export type DemoRect = { x: number; y: number; width: number; height: number };

export type DemoCommand =
  | { kind: "locate"; id: string; selector: string; text?: string }
  | { kind: "click"; id: string; selector: string; text?: string }
  | { kind: "type"; id: string; selector: string; text?: string; value: string };

export type DemoEvent =
  | { kind: "height"; height: number }
  | { kind: "agent"; mode: "tell" | "ask"; text: string }
  | { kind: "link"; url: string }
  | { kind: "located"; id: string; rect: DemoRect | null }
  | { kind: "done"; id: string };

const TYPE_STEP_MS = 45;

function isCommand(candidate: unknown): candidate is DemoCommand {
  if (typeof candidate !== "object" || candidate === null) return false;
  const fields = candidate as Record<string, unknown>;
  const isKnownKind = fields.kind === "locate" || fields.kind === "click" || fields.kind === "type";
  return isKnownKind && typeof fields.id === "string" && typeof fields.selector === "string";
}

/** The element the pointer means: the first match of the selector, or the first that names the text. */
function find(selector: string, text?: string): HTMLElement | null {
  const candidates = [...document.querySelectorAll<HTMLElement>(selector)];
  if (!text) return candidates[0] ?? null;
  return candidates.find((element) => element.textContent?.includes(text) || element.getAttribute("aria-label")?.includes(text)) ?? null;
}

/** Sets a React-controlled field the way typing does, so the view's onChange runs. */
function setFieldValue(field: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const prototype = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(field, value);
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

/**
 * The browser scrolls the landing itself to an element that takes focus in this same-origin frame. So a card
 * moves focus only while the visitor is in it, and never scrolls to it.
 */
export function keepScrollWithVisitor(): void {
  const focusNatively = HTMLElement.prototype.focus;
  HTMLElement.prototype.focus = function focusWithoutScroll(this: HTMLElement, options?: FocusOptions) {
    if (document.hasFocus()) focusNatively.call(this, { ...options, preventScroll: true });
  };
}

function distanceIntoView(start: number, end: number, viewStart: number, viewEnd: number): number {
  if (start < viewStart) return start - viewStart;
  return Math.max(0, Math.min(end - viewEnd, start - viewStart));
}

/** Scrolls only the card's own scrollers. Do not use scrollIntoView: it also scrolls the landing around this frame. */
function revealInCard(element: HTMLElement): void {
  for (let scroller = element.parentElement; scroller; scroller = scroller.parentElement) {
    const target = element.getBoundingClientRect();
    const view = scroller.getBoundingClientRect();
    scroller.scrollLeft += distanceIntoView(target.left, target.right, view.left, view.right);
    scroller.scrollTop += distanceIntoView(target.top, target.bottom, view.top, view.bottom);
  }
}

export async function runCommand(message: unknown, post: (event: DemoEvent) => void): Promise<void> {
  if (!isCommand(message)) return;
  const element = find(message.selector, message.text);
  if (message.kind === "locate") {
    if (element) revealInCard(element);
    const rect = element?.getBoundingClientRect();
    post({ kind: "located", id: message.id, rect: rect ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height } : null });
    return;
  }
  if (element && message.kind === "click") {
    element.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    element.click();
  }
  if (message.kind === "type" && (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement)) {
    for (let length = 0; length <= message.value.length; length += 1) {
      setFieldValue(element, message.value.slice(0, length));
      await new Promise((resolve) => setTimeout(resolve, TYPE_STEP_MS));
    }
  }
  post({ kind: "done", id: message.id });
}
