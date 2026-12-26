import { Fragment } from "react";

import { Icon, type IconName } from "../../kit/plate";

export type Mode = "wand" | "eraser" | "compare" | "versions" | "advanced";

type RailMode = { mode: Mode; label: string; key: string; tip: string; icon: IconName; edits: boolean };

const RAIL_MODES: readonly RailMode[] = [
  { mode: "wand", label: "Select", key: "W", tip: "Select by color · W", icon: "wand", edits: true },
  { mode: "eraser", label: "Eraser", key: "E", tip: "Erase or restore by painting · E", icon: "eraser", edits: true },
  { mode: "compare", label: "Compare", key: "C", tip: "Before and after · C", icon: "compare", edits: false },
  { mode: "versions", label: "Versions", key: "V", tip: "Every saved version · V", icon: "layers", edits: false },
  { mode: "advanced", label: "Advanced", key: "A", tip: "Re-cut with other settings · A", icon: "sliders", edits: true },
];
const LAST_TOOL_MODE: Mode = "compare";
const PAUSED_TIP = "Paused while your agent works";

export const MODE_KEYS: Readonly<Record<string, Mode>> = Object.fromEntries(
  RAIL_MODES.map(({ mode, key }) => [key.toLowerCase(), mode]),
);

export function isEditingMode(mode: Mode): boolean {
  return RAIL_MODES.some((railMode) => railMode.mode === mode && railMode.edits);
}

type RailProps = {
  mode: Mode;
  onMode: (mode: Mode) => void;
  paused: boolean;
  hasNewVersion: boolean;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
};

export function Rail({ mode, onMode, paused, hasNewVersion, canUndo, canRedo, onUndo, onRedo }: RailProps) {
  return (
    <div className="cut-rail" role="toolbar" aria-label="Tools">
      {RAIL_MODES.map((railMode) => {
        const isPaused = paused && railMode.edits;
        const showsBadge = railMode.mode === "versions" && hasNewVersion && mode !== "versions";
        return (
          <Fragment key={railMode.mode}>
            <button
              type="button"
              className="cut-tool"
              aria-label={railMode.label}
              aria-description={showsBadge ? "new version" : undefined}
              aria-pressed={railMode.mode === mode}
              aria-keyshortcuts={railMode.key}
              disabled={isPaused}
              data-tip={isPaused ? PAUSED_TIP : railMode.tip}
              onClick={() => onMode(railMode.mode)}
            >
              <Icon name={railMode.icon} />
              <span className="cut-lbl">{railMode.label}</span>
              {showsBadge && <span className="cut-badge" aria-hidden="true" />}
            </button>
            {railMode.mode === LAST_TOOL_MODE && <span className="cut-sep" aria-hidden="true" />}
          </Fragment>
        );
      })}
      <span className="cut-sep" aria-hidden="true" />
      <button
        type="button"
        className="cut-tool"
        aria-label="Undo"
        disabled={!canUndo}
        aria-keyshortcuts="Control+Z"
        data-tip="Undo · Ctrl Z"
        onClick={onUndo}
      >
        <Icon name="undo" />
        <span className="cut-lbl">Undo</span>
      </button>
      <button
        type="button"
        className="cut-tool"
        aria-label="Redo"
        disabled={!canRedo}
        aria-keyshortcuts="Control+Shift+Z"
        data-tip="Redo · Ctrl Shift Z"
        onClick={onRedo}
      >
        <Icon name="redo" />
        <span className="cut-lbl">Redo</span>
      </button>
    </div>
  );
}
