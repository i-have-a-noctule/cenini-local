import { useId, type ReactNode } from "react";

import { Icon } from "../../kit/plate";
import type { BrushMode, WandSettings } from "./engine";

export const TOLERANCE_RANGE = { min: 1, max: 100, start: 24 } as const;
export const BRUSH_RANGE = { min: 4, max: 120, start: 28, keyStep: 4 } as const;

export type BrushSettings = { size: number; mode: BrushMode };

type RangeFieldProps = {
  label: ReactNode;
  output: string;
  min: number;
  max: number;
  current: number;
  help: string;
  onChange: (next: number) => void;
};

export function RangeField({ label, output, min, max, current, help, onChange }: RangeFieldProps) {
  const inputId = useId();
  const helpId = useId();
  return (
    <div className="cut-field">
      <label className="cut-fl" htmlFor={inputId}>
        <span>{label}</span>
        <output className="m" htmlFor={inputId}>
          {output}
        </output>
      </label>
      <input
        id={inputId}
        type="range"
        className="cut-range"
        min={min}
        max={max}
        value={current}
        aria-describedby={helpId}
        onChange={(event) => onChange(Number(event.target.value))}
      />
      <span id={helpId} className="cut-help">
        {help}
      </span>
    </div>
  );
}

type CheckFieldProps = { label: ReactNode; checked: boolean; help: string; onChange: (next: boolean) => void };

export function CheckField({ label, checked, help, onChange }: CheckFieldProps) {
  const helpId = useId();
  return (
    <div className="cut-field">
      <label className="cut-checkrow">
        <input
          type="checkbox"
          className="check"
          checked={checked}
          aria-describedby={helpId}
          onChange={(event) => onChange(event.target.checked)}
        />
        {label}
      </label>
      <span id={helpId} className="cut-help">
        {help}
      </span>
    </div>
  );
}

export function WandOptions({ wand, onChange }: { wand: WandSettings; onChange: (next: WandSettings) => void }) {
  return (
    <div className="cut-row">
      <RangeField
        label="Tolerance"
        output={String(wand.tolerance)}
        min={TOLERANCE_RANGE.min}
        max={TOLERANCE_RANGE.max}
        current={wand.tolerance}
        help="Low picks only very close colors. High picks a wider range of colors."
        onChange={(tolerance) => onChange({ ...wand, tolerance })}
      />
      <CheckField
        label="Only touching pixels"
        checked={wand.contiguous}
        help={
          wand.contiguous
            ? "Selects the area you click and what touches it."
            : "Selects that color everywhere in the image."
        }
        onChange={(contiguous) => onChange({ ...wand, contiguous })}
      />
    </div>
  );
}

export function EraserOptions({ brush, onChange }: { brush: BrushSettings; onChange: (next: BrushSettings) => void }) {
  return (
    <div className="cut-row">
      <div className="cut-field cut-field-fixed">
        <span className="cut-fl">Mode</span>
        <div className="cut-seg" role="group" aria-label="Eraser mode">
          <button type="button" aria-pressed={brush.mode === "erase"} onClick={() => onChange({ ...brush, mode: "erase" })}>
            <Icon name="eraser" /> Erase
          </button>
          <button type="button" aria-pressed={brush.mode === "keep"} onClick={() => onChange({ ...brush, mode: "keep" })}>
            <Icon name="restore" /> Restore
          </button>
        </div>
      </div>
      <RangeField
        label="Size"
        output={`${brush.size} px`}
        min={BRUSH_RANGE.min}
        max={BRUSH_RANGE.max}
        current={brush.size}
        help="Brush width in image pixels. Keys [ and ] change it."
        onChange={(size) => onChange({ ...brush, size })}
      />
    </div>
  );
}

export function CompareOptions({ children }: { children?: ReactNode }) {
  return (
    <div className="cut-row cut-row-center">
      <p className="cut-help cut-grow">Arrow keys move the line when the image has focus.</p>
      {children}
    </div>
  );
}

export function brushSizeStepped(size: number, direction: 1 | -1): number {
  const stepped = size + direction * BRUSH_RANGE.keyStep;
  return Math.max(BRUSH_RANGE.min, Math.min(BRUSH_RANGE.max, stepped));
}
