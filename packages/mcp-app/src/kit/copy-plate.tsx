import { useState } from "react";

import { Icon } from "./plate";

export type CopyState = "idle" | "copied" | "blocked";

const COPY_NOTE: Record<CopyState, string | null> = {
  idle: null,
  copied: "Copied",
  blocked: "Copy is blocked here. Select the text to copy it.",
};

type CopyProps = { text: string; label: string };

export function CopyIcon({ text, label }: CopyProps) {
  const { copyState, copy } = useCopy(text);
  const note = COPY_NOTE[copyState];
  const isBlocked = copyState === "blocked";
  return (
    <>
      <button type="button" className="copy-icon" title={note ?? label} onClick={() => void copy()}>
        <Icon name={copyState === "copied" ? "check" : "copy"} />
        <span className="sr">{label}</span>
      </button>
      {note && (
        <span className={isBlocked ? "m mut copy-note" : "sr"} role="status">
          {note}
        </span>
      )}
    </>
  );
}

export function copyNoteOf(copyState: CopyState): string | null {
  return COPY_NOTE[copyState];
}

export function useCopy(text: string): { copyState: CopyState; copy: () => Promise<void> } {
  const [copyState, setCopyState] = useState<CopyState>("idle");

  async function copy() {
    setCopyState((await copyText(text)) ? "copied" : "blocked");
  }

  return { copyState, copy };
}

/**
 * Chat hosts render the card in a sandboxed iframe without the clipboard-write permission, so
 * navigator.clipboard rejects there. The selection copy runs first, inside the click, and works
 * without that permission; the Clipboard API is the fallback for hosts that drop execCommand.
 */
export async function copyText(text: string): Promise<boolean> {
  if (copyBySelection(text)) return true;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

function runCopyCommand(): boolean {
  try {
    return document.execCommand("copy");
  } catch {
    return false;
  }
}

function copyBySelection(text: string): boolean {
  const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const field = document.createElement("textarea");
  field.value = text;
  field.setAttribute("readonly", "");
  field.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;pointer-events:none";
  document.body.append(field);
  field.select();
  const isCopied = runCopyCommand();
  field.remove();
  previousFocus?.focus({ preventScroll: true });
  return isCopied;
}
