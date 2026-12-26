import type { ReactElement, ReactNode } from "react";

export type PlateVariant = "ink" | "outline" | "quiet" | "icon" | "chip";

export type IconName =
  | "open"
  | "copy"
  | "box"
  | "x"
  | "plus"
  | "chev"
  | "back"
  | "down"
  | "more"
  | "cut"
  | "search"
  | "expand"
  | "reduce"
  | "bookmark"
  | "check"
  | "wand"
  | "eraser"
  | "restore"
  | "compare"
  | "layers"
  | "sliders"
  | "undo"
  | "redo"
  | "minus"
  | "fit"
  | "thumb-up"
  | "thumb-down"
  | "send";

const STROKE = { fill: "none", stroke: "currentColor", strokeWidth: 1.3 } as const;
const ROUND_STROKE = { ...STROKE, strokeLinecap: "round", strokeLinejoin: "round" } as const;
const THUMB_PATH =
  "M4.5 7v6.5h-2V7zM4.5 7l2.7-4.5c1 0 1.7.8 1.5 1.8L8.3 6.5h4c.9 0 1.5.8 1.3 1.6l-1.1 4.4c-.2.6-.7 1-1.3 1H4.5";

const ICONS: Record<IconName, ReactElement> = {
  open: <path {...STROKE} d="M9 2h5v5M14 2 7.5 8.5M12 9.5V14H2V4h4.5" />,
  copy: (
    <g {...STROKE}>
      <rect x="5" y="5" width="9" height="9" rx=".5" />
      <path d="M11 5V2.5a.5.5 0 0 0-.5-.5h-8a.5.5 0 0 0-.5.5v8a.5.5 0 0 0 .5.5H5" />
    </g>
  ),
  box: <path {...STROKE} d="M2 5h12v9H2zM1.5 2h13v3h-13zM6 8h4" />,
  x: <path {...STROKE} d="m3.5 3.5 9 9m0-9-9 9" />,
  plus: <path {...STROKE} d="M8 2.5v11M2.5 8h11" />,
  chev: <path {...STROKE} d="m6 3.5 4.5 4.5L6 12.5" />,
  back: <path {...STROKE} d="M13 8H3.5M7.5 3.5 3 8l4.5 4.5" />,
  down: <path {...STROKE} d="M8 2v9M4 7.5 8 11.5l4-4M2.5 14h11" />,
  more: (
    <g fill="currentColor">
      <circle cx="3" cy="8" r="1.3" />
      <circle cx="8" cy="8" r="1.3" />
      <circle cx="13" cy="8" r="1.3" />
    </g>
  ),
  cut: (
    <g {...STROKE}>
      <circle cx="4" cy="12" r="2" />
      <circle cx="12" cy="12" r="2" />
      <path d="M5.5 10.5 12 2M10.5 10.5 4 2" />
    </g>
  ),
  expand: <path {...STROKE} d="M2.5 6V2.5H6M13.5 6V2.5H10M2.5 10v3.5H6M13.5 10v3.5H10" />,
  reduce: <path {...STROKE} d="M6 2.5V6H2.5M10 2.5V6h3.5M6 13.5V10H2.5M10 13.5V10h3.5" />,
  check: <path {...STROKE} d="m3 8.5 3.2 3.2L13 4.5" />,
  bookmark: <path {...STROKE} d="M4 2h8v12l-4-2.8L4 14z" />,
  search: (
    <g {...STROKE}>
      <circle cx="7" cy="7" r="4.5" />
      <path d="m10.5 10.5 4 4" />
    </g>
  ),
  wand: <path {...ROUND_STROKE} d="m2.5 13.5 7-7M9.5 2.5v2M13.5 6.5h-2M12.3 3.7l-1.4 1.4M12.6 9.8l-1-1" />,
  eraser: (
    <path
      {...ROUND_STROKE}
      d="M6.4 13.5h7.1M3 9.4 8.9 3.5a1.3 1.3 0 0 1 1.8 0l2.3 2.3a1.3 1.3 0 0 1 0 1.8L7.1 13.5H5.9L3 10.6a.9.9 0 0 1 0-1.2zM5.6 6.8l4.1 4.1"
    />
  ),
  restore: <path {...ROUND_STROKE} d="M13.5 2.5 7.5 8.5M7 9c-2.2-.3-3.6 1-3.6 3.6 0 .5-.4.9-.9.9 2.6 1 5.6.2 5.6-2.5" />,
  compare: (
    <g {...ROUND_STROKE}>
      <rect x="2" y="3" width="12" height="10" rx=".5" />
      <path d="M8 1.5v13" />
      <path d="M8 3h6v10H8" fill="currentColor" fillOpacity=".25" stroke="none" />
    </g>
  ),
  layers: <path {...ROUND_STROKE} d="M8 2.2 2.2 5.1 8 8l5.8-2.9zM2.2 8 8 10.9 13.8 8M2.2 10.9 8 13.8l5.8-2.9" />,
  sliders: (
    <g {...ROUND_STROKE}>
      <path d="M2.5 4.5h6m3 0h2M2.5 8h2m3 0h6M2.5 11.5h7m3 0h1" />
      <circle cx="10" cy="4.5" r="1.5" />
      <circle cx="6" cy="8" r="1.5" />
      <circle cx="11" cy="11.5" r="1.5" />
    </g>
  ),
  undo: <path {...ROUND_STROKE} d="M5 3 2 6l3 3M2.5 6H10a4 4 0 0 1 0 8H7" />,
  redo: <path {...ROUND_STROKE} d="m11 3 3 3-3 3M13.5 6H6a4 4 0 0 0 0 8h3" />,
  minus: <path {...ROUND_STROKE} d="M3.5 8h9" />,
  fit: <path {...ROUND_STROKE} d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10" />,
  "thumb-up": <path {...ROUND_STROKE} d={THUMB_PATH} />,
  "thumb-down": (
    <g transform="rotate(180 8 8)">
      <path {...ROUND_STROKE} d={THUMB_PATH} />
    </g>
  ),
  send: <path {...ROUND_STROKE} d="M2.5 8h10M9 4.5 12.5 8 9 11.5" />,
};

const VARIANT_CLASS: Record<PlateVariant, string> = {
  ink: "",
  outline: "outline",
  quiet: "quiet",
  icon: "icon",
  chip: "chipbtn",
};

export function Icon({ name }: { name: IconName }) {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      {ICONS[name]}
    </svg>
  );
}

type PlateProps = {
  children: ReactNode;
  variant?: PlateVariant;
  size?: "md" | "sm";
  icon?: IconName;
  busy?: boolean;
  disabled?: boolean;
  type?: "button" | "submit";
  onClick?: () => void;
};

export function Plate({
  children,
  variant = "ink",
  size = "md",
  icon,
  busy = false,
  disabled = false,
  type = "button",
  onClick,
}: PlateProps) {
  const isIconOnly = variant === "icon";
  const className = ["plate", VARIANT_CLASS[variant], size === "sm" && "sm"].filter(Boolean).join(" ");

  function handleClick() {
    if (busy) return;
    onClick?.();
  }

  return (
    <button type={type} className={className} aria-busy={busy || undefined} disabled={disabled} onClick={handleClick}>
      {isIconOnly ? (
        <>
          {icon && <Icon name={icon} />}
          <span className="sr">{children}</span>
        </>
      ) : (
        <>
          {children}
          {icon && <Icon name={icon} />}
        </>
      )}
    </button>
  );
}
