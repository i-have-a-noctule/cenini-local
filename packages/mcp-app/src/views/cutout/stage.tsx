import {
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type Ref,
  type RefObject,
} from "react";

import { countText } from "../../kit/count-text";
import { Chip, Tag } from "../../kit/marks";
import { Icon, Plate } from "../../kit/plate";
import type { CutoutVersion } from "../types";
import type { AreaEffect, CutoutEngine, Point, WandSettings } from "./engine";
import type { Mode } from "./rail";
import type { BrushSettings } from "./tool-options";
import type { Intro } from "./use-intro";
import type { Room } from "./use-room";
import {
  FIT_ZOOM,
  MAX_SCALE,
  PIXELATED_SCALE,
  WHEEL_STEP,
  ZOOM_STEP,
  anchoredScroll,
  clampZoom,
  fitScale,
  type ZoomAnchor,
} from "./zoom";

const FULL_PERCENT = 100;
const SPLIT_KEY_STEP = 5;
const CANVAS_PADDING_PX = 28;
const PRIMARY_POINTER_BUTTON = 0;
const MIDDLE_POINTER_BUTTON = 1;
const TOAST_MS = 2600;
const CROSS_FADE_MS = 550;
const STAGE_LABEL = "Cutout image. W select, E eraser, C compare, V versions, A advanced, Ctrl Z undo, plus and minus zoom.";
const SPLIT_KEYS: Readonly<Record<string, number>> = { ArrowLeft: -SPLIT_KEY_STEP, ArrowRight: SPLIT_KEY_STEP };
const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

type Drag = { kind: "brush" } | { kind: "split" } | { kind: "pan"; clientX: number; clientY: number; scrollLeft: number; scrollTop: number };

export type StageControls = { zoomIn: () => void; zoomOut: () => void; fitView: () => void };

type StageProps = {
  room: Room;
  engine: CutoutEngine;
  mode: Mode;
  viewing: CutoutVersion | null;
  wand: WandSettings;
  brush: BrushSettings;
  splitPercent: number;
  intro: Intro;
  controls: Ref<StageControls>;
  onSplit: (splitPercent: number) => void;
  onBack: () => void;
};

export function Stage({ room, engine, mode, viewing, wand, brush, splitPercent, intro, controls, onSplit, onBack }: StageProps) {
  const viewport = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const cutoutCanvas = useRef<HTMLCanvasElement>(null);
  const originalCanvas = useRef<HTMLCanvasElement>(null);
  const selectionCanvas = useRef<HTMLCanvasElement>(null);
  const ghostCanvas = useRef<HTMLCanvasElement>(null);
  const brushCursor = useRef<HTMLSpanElement>(null);
  const drag = useRef<Drag | null>(null);
  const painted = useRef<CutoutEngine | null>(null);
  const pendingAnchor = useRef<ZoomAnchor | null>(null);
  const shownVersion = useRef(room.loadedVersion);
  const [isSpaceHeld, setSpaceHeld] = useState(false);
  const [zoom, setZoom] = useState(FIT_ZOOM);
  const fit = useFitScale(viewport, engine);
  useEffect(() => setZoom((current) => (fit > 0 ? clampZoom(current, fit) : current)), [fit]);
  const frames = useMemo(
    () => ({ cutout: new ImageData(engine.width, engine.height), selection: new ImageData(engine.width, engine.height) }),
    [engine],
  );

  const scale = fit * zoom;
  const isSplit = mode === "compare" || intro.playing;
  const shownSplit = intro.playing ? intro.splitPercent : splitPercent;
  const isWorking = room.agentWork !== null || room.busy === "recut";
  const canEdit = room.canEdit && viewing === null && !intro.playing;
  const canPaint = canEdit && mode === "eraser";
  const canPan = zoom > FIT_ZOOM;

  function zoomTo(nextZoom: number, clientPoint?: { clientX: number; clientY: number }): void {
    const clamped = clampZoom(nextZoom, fit);
    if (clamped === zoom) return;
    pendingAnchor.current = zoomAnchor(viewport.current, stage.current, clientPoint);
    setZoom(clamped);
  }

  useImperativeHandle(controls, () => ({
    zoomIn: () => zoomTo(zoom * ZOOM_STEP),
    zoomOut: () => zoomTo(zoom / ZOOM_STEP),
    fitView: () => zoomTo(FIT_ZOOM),
  }));

  useLayoutEffect(() => {
    const anchor = pendingAnchor.current;
    const scroller = viewport.current;
    const stageElement = stage.current;
    pendingAnchor.current = null;
    if (!anchor || !scroller || !stageElement) return;
    const scroll = anchoredScroll(
      { left: stageElement.offsetLeft, top: stageElement.offsetTop },
      { width: stageElement.offsetWidth, height: stageElement.offsetHeight },
      anchor,
    );
    scroller.scrollLeft = scroll.left;
    scroller.scrollTop = scroll.top;
  }, [scale]);

  useEffect(() => {
    const scroller = viewport.current;
    if (!scroller) return;
    const zoomByWheel = (event: WheelEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      zoomTo(event.deltaY < 0 ? zoom * WHEEL_STEP : zoom / WHEEL_STEP, event);
    };
    scroller.addEventListener("wheel", zoomByWheel, { passive: false });
    return () => scroller.removeEventListener("wheel", zoomByWheel);
  }, [zoom, fit]);

  function paintCutout(): void {
    const context = cutoutCanvas.current?.getContext("2d");
    if (!context) return;
    const isFreshFrame = painted.current !== engine;
    const changedRect = engine.takeChangedRect();
    const rect = isFreshFrame ? engine.fullRect : changedRect;
    if (!rect) return;
    engine.render(frames.cutout, 0, rect);
    context.putImageData(frames.cutout, 0, 0, rect.x, rect.y, rect.width, rect.height);
    painted.current = engine;
  }

  useLayoutEffect(() => {
    const isNewVersion = shownVersion.current !== null && shownVersion.current !== room.loadedVersion;
    shownVersion.current = room.loadedVersion;
    if (isNewVersion) crossFade(cutoutCanvas.current, ghostCanvas.current);
  }, [room.loadedVersion]);

  useEffect(paintCutout, [engine, room.editRevision]);

  useEffect(() => {
    const original = new ImageData(engine.width, engine.height);
    engine.render(original, engine.width, engine.fullRect);
    originalCanvas.current?.getContext("2d")?.putImageData(original, 0, 0);
  }, [engine]);

  useEffect(() => {
    engine.renderSelection(frames.selection);
    selectionCanvas.current?.getContext("2d")?.putImageData(frames.selection, 0, 0);
  }, [engine, frames, room.editRevision]);

  function applySelection(effect: AreaEffect): void {
    if (!engine.applySelection(effect)) return;
    room.edited(effect === "keep" ? "Restored the selected area" : "Erased the selected area");
  }

  function clearSelection(): void {
    engine.clearSelection();
    room.edited(null);
  }

  function handlePointerDown(event: PointerEvent<HTMLDivElement>): void {
    const startsPan = isSpaceHeld || event.button === MIDDLE_POINTER_BUTTON;
    if (startsPan && viewport.current) {
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      const { scrollLeft, scrollTop } = viewport.current;
      drag.current = { kind: "pan", clientX: event.clientX, clientY: event.clientY, scrollLeft, scrollTop };
      return;
    }
    if (event.button !== PRIMARY_POINTER_BUTTON) return;
    const startsSplitDrag = mode === "compare" && !intro.playing;
    if (startsSplitDrag) {
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = { kind: "split" };
      onSplit(splitPercentAt(event));
      return;
    }
    if (!canEdit) return;
    const point = imagePoint(event, engine);
    if (mode === "wand") {
      engine.select(point, wand, event.shiftKey);
      room.edited(null);
      return;
    }
    if (mode !== "eraser") return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { kind: "brush" };
    engine.beginStroke(point, brush.size, brush.mode);
    paintCutout();
  }

  function handlePointerMove(event: PointerEvent<HTMLDivElement>): void {
    if (canPaint) placeBrushCursor(brushCursor.current, event, brush.size / engine.width);
    const current = drag.current;
    if (current?.kind === "pan" && viewport.current) {
      viewport.current.scrollLeft = current.scrollLeft - (event.clientX - current.clientX);
      viewport.current.scrollTop = current.scrollTop - (event.clientY - current.clientY);
      return;
    }
    if (current?.kind === "split") onSplit(splitPercentAt(event));
    if (current?.kind !== "brush") return;
    engine.extendStroke(imagePoint(event, engine));
    paintCutout();
  }

  function handlePointerEnd(): void {
    const finished = drag.current;
    drag.current = null;
    if (finished?.kind === "brush" && engine.endStroke()) room.edited(null);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.code === "Space") {
      event.preventDefault();
      setSpaceHeld(true);
      return;
    }
    const splitStep = mode === "compare" ? SPLIT_KEYS[event.key] : undefined;
    if (splitStep === undefined) return;
    event.preventDefault();
    onSplit(clampPercent(splitPercent + splitStep));
  }

  function hideBrushCursor(): void {
    if (brushCursor.current) brushCursor.current.style.display = "none";
  }

  const showsSelectionBar = mode === "wand" && engine.selectedAreas > 0 && canEdit;
  const stageSize = fit > 0 ? { width: `${engine.width * scale}px`, height: `${engine.height * scale}px` } : undefined;
  return (
    <div className="cut-viewport">
      <div
        ref={viewport}
        className="cut-canvas"
        data-can-pan={canPan || undefined}
      >
        <div
          ref={stage}
          className="cut-stage alpha"
          style={{ ...stageSize, "--ar": engine.width / engine.height, "--split": `${shownSplit}%` }}
          data-mode={mode}
          data-split={isSplit || undefined}
          data-viewing={viewing !== null || undefined}
          data-restoring={brush.mode === "keep" || undefined}
          data-working={isWorking || undefined}
          data-pixelated={scale >= PIXELATED_SCALE || undefined}
          data-space={isSpaceHeld || undefined}
          tabIndex={0}
          role="application"
          aria-label={STAGE_LABEL}
          onKeyDown={handleKeyDown}
          onKeyUp={(event) => event.code === "Space" && setSpaceHeld(false)}
          onBlur={() => setSpaceHeld(false)}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerEnd}
          onPointerCancel={handlePointerEnd}
          onPointerLeave={hideBrushCursor}
        >
          <canvas ref={cutoutCanvas} width={engine.width} height={engine.height} aria-hidden="true" />
          <canvas ref={ghostCanvas} className="cut-ghost" width={engine.width} height={engine.height} aria-hidden="true" />
          <canvas
            ref={originalCanvas}
            className="cut-original"
            width={engine.width}
            height={engine.height}
            aria-hidden="true"
          />
          <canvas ref={selectionCanvas} width={engine.width} height={engine.height} aria-hidden="true" />
          {isSplit && <SplitDivider isIntro={intro.playing} />}
          <span ref={brushCursor} className="cut-cursor" aria-hidden="true" />
          {viewing && <VersionPicture version={viewing} />}
          <span className="cut-scan" aria-hidden="true" />
        </div>
      </div>
      <OnStage room={room} viewing={viewing} isHidden={isSplit} onBack={onBack} />
      {showsSelectionBar && (
        <div className="cut-selbar" role="region" aria-label="Selection actions">
          <span>{countText(engine.selectedAreas, "area")} selected</span>
          <Plate size="sm" onClick={() => applySelection("remove")}>
            <Icon name="eraser" /> Erase
          </Plate>
          <Plate size="sm" variant="outline" onClick={() => applySelection("keep")}>
            Restore
          </Plate>
          <Plate variant="quiet" onClick={clearSelection}>
            Clear
          </Plate>
        </div>
      )}
      <ZoomGroup
        scale={scale}
        canZoomOut={zoom > FIT_ZOOM}
        canZoomIn={scale < MAX_SCALE}
        onZoomOut={() => zoomTo(zoom / ZOOM_STEP)}
        onActualSize={() => zoomTo(1 / fit)}
        onZoomIn={() => zoomTo(zoom * ZOOM_STEP)}
        onFit={() => zoomTo(FIT_ZOOM)}
      />
      <Toast notice={room.notice} />
    </div>
  );
}

type OnStageProps = { room: Room; viewing: CutoutVersion | null; isHidden: boolean; onBack: () => void };

function OnStage({ room, viewing, isHidden, onBack }: OnStageProps) {
  const loadedVersion = room.loadedVersion ?? room.session.version;
  if (viewing) {
    return (
      <div className="cut-onstage">
        <Tag>Looking at v{viewing.version}</Tag>
        <Chip variant="over">view only</Chip>
        <Plate size="sm" onClick={onBack}>
          Back to {room.dirty ? "my edits" : `v${loadedVersion}`}
        </Plate>
      </div>
    );
  }
  if (isHidden) return null;
  return (
    <div className="cut-onstage">
      <Chip variant="over">
        v{loadedVersion}
        {room.dirty && " + unsaved edits"}
      </Chip>
    </div>
  );
}

type ZoomGroupProps = {
  scale: number;
  canZoomOut: boolean;
  canZoomIn: boolean;
  onZoomOut: () => void;
  onActualSize: () => void;
  onZoomIn: () => void;
  onFit: () => void;
};

function ZoomGroup({ scale, canZoomOut, canZoomIn, onZoomOut, onActualSize, onZoomIn, onFit }: ZoomGroupProps) {
  return (
    <div className="cut-zoom" role="group" aria-label="Zoom">
      <button type="button" aria-label="Zoom out" title="Zoom out · minus" disabled={!canZoomOut} onClick={onZoomOut}>
        <Icon name="minus" />
      </button>
      <button type="button" className="cut-zoom-percent" title="Show at 100%" onClick={onActualSize}>
        {Math.round(scale * FULL_PERCENT)}%
      </button>
      <button type="button" aria-label="Zoom in" title="Zoom in · plus" disabled={!canZoomIn} onClick={onZoomIn}>
        <Icon name="plus" />
      </button>
      <button type="button" aria-label="Fit to view" title="Fit · 0" onClick={onFit}>
        <Icon name="fit" />
      </button>
    </div>
  );
}

function Toast({ notice }: { notice: string | null }) {
  const [shown, setShown] = useState<string | null>(null);
  useEffect(() => {
    setShown(notice);
    if (notice === null) return;
    const timer = window.setTimeout(() => setShown(null), TOAST_MS);
    return () => window.clearTimeout(timer);
  }, [notice]);
  if (shown === null) return null;
  return (
    <p className="cut-toast" role="status">
      {shown}
    </p>
  );
}

function SplitDivider({ isIntro }: { isIntro: boolean }) {
  return (
    <>
      <span className="cut-divider" aria-hidden="true" />
      <span className="cut-sidelbl left" aria-hidden="true">
        <Chip variant="over">{isIntro ? "Background removed" : "Cutout"}</Chip>
      </span>
      <span className="cut-sidelbl right" aria-hidden="true">
        <Chip variant="over">Original</Chip>
      </span>
    </>
  );
}

function VersionPicture({ version }: { version: CutoutVersion }) {
  if (!version.thumb_url) {
    return (
      <span className="cut-picture hatch">
        <span className="m mut">No preview of v{version.version} here</span>
      </span>
    );
  }
  return (
    <img className="cut-picture" src={version.thumb_url} alt={`Cutout v${version.version}`} decoding="async" />
  );
}

function useFitScale(viewport: RefObject<HTMLDivElement | null>, engine: CutoutEngine): number {
  const [fit, setFit] = useState(0);
  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const measure = () => {
      const viewportSize = { width: element.clientWidth, height: element.clientHeight };
      setFit(fitScale(viewportSize, { width: engine.width, height: engine.height }, CANVAS_PADDING_PX));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [viewport, engine]);
  return fit;
}

/** Without a client point the zoom keeps the middle of the viewport in place. */
function zoomAnchor(
  scroller: HTMLDivElement | null,
  stageElement: HTMLDivElement | null,
  clientPoint?: { clientX: number; clientY: number },
): ZoomAnchor | null {
  if (!scroller || !stageElement) return null;
  const viewportBounds = scroller.getBoundingClientRect();
  const stageBounds = stageElement.getBoundingClientRect();
  const clientX = clientPoint?.clientX ?? viewportBounds.left + viewportBounds.width / 2;
  const clientY = clientPoint?.clientY ?? viewportBounds.top + viewportBounds.height / 2;
  return {
    shareX: (clientX - stageBounds.left) / stageBounds.width,
    shareY: (clientY - stageBounds.top) / stageBounds.height,
    viewportX: clientX - viewportBounds.left,
    viewportY: clientY - viewportBounds.top,
  };
}

function crossFade(source: HTMLCanvasElement | null, ghost: HTMLCanvasElement | null): void {
  const context = ghost?.getContext("2d");
  if (!source || !ghost || !context || window.matchMedia(REDUCED_MOTION_QUERY).matches) return;
  context.clearRect(0, 0, ghost.width, ghost.height);
  context.drawImage(source, 0, 0);
  ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: CROSS_FADE_MS, easing: "ease-out", fill: "forwards" });
}

function imagePoint(event: PointerEvent<HTMLElement>, engine: CutoutEngine): Point {
  const bounds = event.currentTarget.getBoundingClientRect();
  return {
    x: clampToIndex(Math.floor(((event.clientX - bounds.left) / bounds.width) * engine.width), engine.width),
    y: clampToIndex(Math.floor(((event.clientY - bounds.top) / bounds.height) * engine.height), engine.height),
  };
}

function clampToIndex(position: number, length: number): number {
  return Math.max(0, Math.min(length - 1, position));
}

function clampPercent(percent: number): number {
  return Math.max(0, Math.min(FULL_PERCENT, percent));
}

function splitPercentAt(event: PointerEvent<HTMLElement>): number {
  const bounds = event.currentTarget.getBoundingClientRect();
  return clampPercent(Math.round(((event.clientX - bounds.left) / bounds.width) * FULL_PERCENT));
}

function placeBrushCursor(cursor: HTMLSpanElement | null, event: PointerEvent<HTMLElement>, sizeShare: number): void {
  if (!cursor) return;
  const bounds = event.currentTarget.getBoundingClientRect();
  const diameter = `${sizeShare * bounds.width}px`;
  Object.assign(cursor.style, {
    display: "block",
    width: diameter,
    height: diameter,
    left: `${event.clientX - bounds.left}px`,
    top: `${event.clientY - bounds.top}px`,
  });
}
