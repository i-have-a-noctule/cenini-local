import type { ReactNode } from "react";

const FULL_PERCENT = 100;
const DEFAULT_WAIT_SIZE = 20;

export function Tag({ children, below = false }: { children: ReactNode; below?: boolean }) {
  return <span className={below ? "tag below" : "tag"}>{children}</span>;
}

type SelectionProps = {
  tag?: string;
  tagBelow?: boolean;
  flush?: boolean;
  dashed?: boolean;
};

export function Selection({ tag, tagBelow = false, flush = false, dashed = false }: SelectionProps) {
  const className = ["selbox", flush && "flush", dashed && "dashed"].filter(Boolean).join(" ");
  return (
    <span className={className} aria-hidden="true">
      {!dashed && (
        <>
          <i />
          <i />
          <i />
          <i />
        </>
      )}
      {tag && <Tag below={tagBelow}>{tag}</Tag>}
    </span>
  );
}

export function Measure({ label }: { label: string }) {
  return (
    <div className="msr" role="img" aria-label={label}>
      <Tag>{label}</Tag>
    </div>
  );
}

type MeterProps = { used: number; max: number; unit?: string };

export function Meter({ used, max, unit }: MeterProps) {
  const usedPercent = max > 0 ? Math.min(FULL_PERCENT, (used / max) * FULL_PERCENT) : FULL_PERCENT;
  const label = unit ? `${used} of ${max} ${unit} used` : `${used} of ${max} used`;
  return (
    <div className="meter" style={{ "--used": `${usedPercent}%` }} role="img" aria-label={label}>
      <span />
    </div>
  );
}

export type ChipVariant = "plain" | "failed" | "degraded" | "over" | "hatch";

export function Chip({ variant = "plain", children }: { variant?: ChipVariant; children: ReactNode }) {
  return <span className={variant === "plain" ? "chip" : `chip ${variant}`}>{children}</span>;
}

export function Live({ label }: { label?: string }) {
  return (
    <span className="live-mark">
      <span className="live" aria-hidden="true" />
      {label && <span className="livetext">{label}</span>}
    </span>
  );
}

export function Wait({ size = DEFAULT_WAIT_SIZE, label = "Working" }: { size?: number; label?: string }) {
  return (
    <svg className="wait" width={size} height={size} viewBox="0 0 100 100" role="img" aria-label={label}>
      <circle cx="19" cy="50" r="17" fill="currentColor" />
      <circle cx="81" cy="50" r="17" fill="var(--live)" />
      <rect x="19" y="45.5" width="62" height="9" fill="var(--rule-accent)" />
    </svg>
  );
}

export function Ringed({ label = "Needs you" }: { label?: string }) {
  return (
    <span className="ringed" role="img" aria-label={label}>
      !
    </span>
  );
}

export function Correction({ children }: { children: ReactNode }) {
  return (
    <p className="err" role="alert">
      {children}
    </p>
  );
}
