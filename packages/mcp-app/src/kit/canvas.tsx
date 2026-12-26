import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode, type Ref, type RefObject } from "react";

import { decodeDataUrl } from "./inline-image";
import { Ringed, Selection } from "./marks";
import { Icon } from "./plate";

const DATA_URL_PREFIX = "data:";

type HeadProps = { kick: string; title: ReactNode; right?: ReactNode };

export function Head({ kick, title, right }: HeadProps) {
  return (
    <header className="cv-head">
      <div className="cv-ht">
        <span className="kick">{kick}</span>
        <h3 className="ttl-sm">{title}</h3>
      </div>
      {right !== undefined && <span className="cv-hr">{right}</span>}
    </header>
  );
}

export type Crumb = { label: string; onBack: () => void; busy: boolean };

type CrumbHeadProps = { kick: string; crumb: Crumb; title: string; right?: ReactNode; below?: ReactNode };

export function CrumbHead({ kick, crumb, title, right, below }: CrumbHeadProps) {
  return (
    <header className="cv-head cv-head-back">
      <button type="button" className="plate outline sm cv-backbtn" aria-busy={crumb.busy || undefined} onClick={crumb.onBack}>
        <Icon name="back" />
        {crumb.label}
      </button>
      <div className="cv-ht">
        <span className="kick">{kick}</span>
        <h3 className="ttl-sm">{title}</h3>
        {below}
      </div>
      {right !== undefined && <span className="cv-hr">{right}</span>}
    </header>
  );
}

export function Thumb({ url }: { url: string | null }) {
  if (!url) return <span className="pic slot" aria-hidden="true" />;
  return (
    <figure className="pic">
      {url.startsWith(DATA_URL_PREFIX) ? <InlineImage dataUrl={url} /> : <img src={url} alt="" decoding="async" loading="lazy" />}
    </figure>
  );
}

/**
 * Paints an inline image on a canvas. Hosts set the card's img-src from the server's resource
 * domains, and a server with none (Cenini Local) gets img-src 'none', which blocks a data: <img>.
 * Decoding the bytes fetches nothing, so no image policy applies.
 */
function InlineImage({ dataUrl }: { dataUrl: string }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    let isCurrent = true;
    void decodeDataUrl(dataUrl).then((bitmap) => {
      const canvas = canvasRef.current;
      if (!bitmap) return;
      if (isCurrent && canvas) {
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
      }
      bitmap.close();
    });
    return () => {
      isCurrent = false;
    };
  }, [dataUrl]);
  return <canvas ref={canvasRef} aria-hidden="true" />;
}

export function Ground({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="cv-ground" role="group" aria-label={label}>
      <div className="cv-row">{children}</div>
    </div>
  );
}

function FrameName({ children }: { children: string }) {
  return <p className="cv-fn">{children}</p>;
}

function useDrawnSize(target: RefObject<HTMLElement | null>): string | null {
  const [drawnSize, setDrawnSize] = useState<string | null>(null);
  useEffect(() => {
    const element = target.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setDrawnSize(formatDrawnSize(element)));
    observer.observe(element);
    return () => observer.disconnect();
  }, [target]);
  return drawnSize;
}

function formatDrawnSize(element: HTMLElement): string {
  const { width, height } = element.getBoundingClientRect();
  return `${Math.round(width)} × ${Math.round(height)}`;
}

function DrawnSize({ of: target }: { of: RefObject<HTMLElement | null> }) {
  const drawnSize = useDrawnSize(target);
  return (
    <span className="tag cv-ds" aria-hidden="true">
      {drawnSize}
    </span>
  );
}

function SizeTag({ label, frameRef }: { label: string | undefined; frameRef: RefObject<HTMLElement | null> }) {
  if (label === undefined) return <DrawnSize of={frameRef} />;
  return <span className="tag cv-ds">{label}</span>;
}

type BoardGround = "hatch" | "slot" | "dither" | "alpha";

type BoardProps = {
  /** The frame name above the board. A board without one shows no name row. */
  name?: string;
  width: number;
  height: number;
  label?: string;
  pad?: boolean;
  center?: boolean;
  ground?: BoardGround;
  selected?: boolean;
  onSelect?: () => void;
  onOpen?: () => void;
  needsYou?: string;
  showDrawnSize?: boolean;
  /** Replaces the measured on-screen size, for a board that knows the real size of its image. */
  sizeLabel?: string;
  /** Controls over the frame, outside its button so they stay their own tab stops. */
  overlay?: ReactNode;
  /** A control in the top right corner of the frame, outside its button like the overlay. */
  corner?: ReactNode;
  className?: string;
  children?: ReactNode;
};

export function Board({
  name,
  width,
  height,
  label,
  pad = false,
  center = false,
  ground,
  selected = false,
  onSelect,
  onOpen,
  needsYou,
  showDrawnSize = false,
  sizeLabel,
  overlay,
  corner,
  className,
  children,
}: BoardProps) {
  const frameRef = useRef<HTMLElement | null>(null);
  const isInteractive = onSelect !== undefined || onOpen !== undefined;
  const frameClassName = ["cv-frame", isInteractive && "tile", pad && "pad", center && "center", ground]
    .filter(Boolean)
    .join(" ");
  const frameContent = (
    <>
      {children}
      {selected && <Selection />}
      {needsYou && (
        <span className="cv-corner">
          <Ringed label={needsYou} />
        </span>
      )}
    </>
  );

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key !== "Enter" || !onOpen) return;
    event.preventDefault();
    onOpen();
  }

  const frame = isInteractive ? (
    <button
      ref={(element) => {
        frameRef.current = element;
      }}
      type="button"
      className={frameClassName}
      aria-pressed={onSelect ? selected : undefined}
      aria-label={label}
      onClick={onSelect ?? onOpen}
      onKeyDown={handleKeyDown}
    >
      {frameContent}
    </button>
  ) : (
    <div
      ref={(element) => {
        frameRef.current = element;
      }}
      className={frameClassName}
      title={label}
    >
      {frameContent}
    </div>
  );

  return (
    <div className={["cv-board", needsYou && "fix", className].filter(Boolean).join(" ")} style={{ "--w": `${width}px`, "--h": `${height}px` }}>
      {name !== undefined && <FrameName>{name}</FrameName>}
      {overlay || corner ? (
        <div className="cv-stage">
          {frame}
          {corner && <div className="cv-corner-act">{corner}</div>}
          {overlay && <div className="cv-overlay">{overlay}</div>}
        </div>
      ) : (
        frame
      )}
      {showDrawnSize ? <SizeTag label={sizeLabel} frameRef={frameRef} /> : <span className="cv-ds-space" aria-hidden="true" />}
    </div>
  );
}

type FootProps = { left: ReactNode; lead?: ReactNode; statusRef?: Ref<HTMLSpanElement>; children?: ReactNode };

export function Foot({ left, lead, statusRef, children }: FootProps) {
  return (
    <footer className="cv-foot">
      {lead}
      <span ref={statusRef} className="cv-fl" role="status" tabIndex={statusRef ? -1 : undefined}>
        {left}
      </span>
      {children}
    </footer>
  );
}
