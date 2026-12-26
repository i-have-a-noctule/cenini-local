import "./cutout.css";

import { useCallback, useEffect, useRef, useState } from "react";

import { useHost } from "../../host";
import { Correction, Wait } from "../../kit/marks";
import { Plate } from "../../kit/plate";
import type { CutoutVersion, CutoutViewData } from "../types";
import { AdvancedPanel } from "./advanced-panel";
import { AgentBar, EditsBanner } from "./banners";
import type { WandSettings } from "./engine";
import { guideFor } from "./guide";
import { ClosedRoom, DoneFooter, RatingButtons, handOffToAgent, tellAgentReopened, type HandOff } from "./hand-off";
import { MODE_KEYS, Rail, isEditingMode, type Mode } from "./rail";
import { Stage, type StageControls } from "./stage";
import {
  BRUSH_RANGE,
  CompareOptions,
  EraserOptions,
  TOLERANCE_RANGE,
  WandOptions,
  brushSizeStepped,
  type BrushSettings,
} from "./tool-options";
import { useIntro } from "./use-intro";
import { useRoom, type Room } from "./use-room";
import { VersionsPanel } from "./versions-panel";

const SPLIT_START_PERCENT = 50;
const TEXT_INPUT_TYPES: ReadonlySet<string> = new Set(["text", "search", "number", "email", "url"]);
const BRUSH_SIZE_KEYS: Readonly<Record<string, 1 | -1>> = { "[": -1, "]": 1 };
const ZOOM_KEYS: Readonly<Record<string, keyof StageControls>> = { "+": "zoomIn", "=": "zoomIn", "-": "zoomOut", "0": "fitView" };

export function CutoutView({ initial, isReplayed }: { initial: CutoutViewData; isReplayed: boolean }) {
  const host = useHost();
  const room = useRoom(initial, isReplayed);
  const [handOff, setHandOff] = useState<HandOff | null>(null);
  const [mode, setMode] = useState<Mode>("wand");
  const [wand, setWand] = useState<WandSettings>({ tolerance: TOLERANCE_RANGE.start, contiguous: true });
  const [brush, setBrush] = useState<BrushSettings>({ size: BRUSH_RANGE.start, mode: "erase" });
  const [splitPercent, setSplitPercent] = useState(SPLIT_START_PERCENT);
  const [viewingVersion, setViewingVersion] = useState<number | null>(null);
  const [seenVersion, setSeenVersion] = useState(initial.session.version);
  const reselectOncePerFrame = useOncePerFrame();
  const stageControls = useRef<StageControls>(null);
  const { session, engine } = room;
  const intro = useIntro(engine !== null);
  const viewing = mode === "versions" ? viewedVersion(room, viewingVersion) : null;
  const newVersion = newAgentVersion(room, seenVersion);
  const canEditLatest = room.canEdit && viewing === null && !intro.playing;
  const guide = guideFor(mode, brush.mode);

  const shortcuts = useWindowKeys();

  if (!room.isOpen && !room.loading) {
    shortcuts.current = ignoreKey;
    return <ClosedRoom room={room} handOff={handOff} onReopen={() => void reopen()} />;
  }

  async function reopen(): Promise<void> {
    const reopenedSession = await room.reopen();
    if (reopenedSession === null) return;
    setHandOff(null);
    await tellAgentReopened(host, reopenedSession);
  }

  async function done(): Promise<void> {
    const finishedVersion = await room.finish();
    if (finishedVersion !== null) setHandOff(await handOffToAgent(host, finishedVersion));
  }

  function chooseMode(next: Mode): void {
    const isPausedMode = !room.canEdit && isEditingMode(next);
    if (isPausedMode) return;
    if (next !== "versions") setViewingVersion(null);
    setMode(next);
    if (next !== mode) clearSelection();
  }

  function clearSelection(): void {
    if (!engine || engine.selectedAreas === 0) return;
    engine.clearSelection();
    room.edited(null);
  }

  function view(version: number | null): void {
    if (version === newVersion) setSeenVersion(session.version);
    setViewingVersion(version);
  }

  function lookAt(version: number): void {
    setSeenVersion(session.version);
    setMode("versions");
    setViewingVersion(version);
  }

  function changeWand(next: WandSettings): void {
    setWand(next);
    if (!engine || engine.selectedAreas === 0) return;
    reselectOncePerFrame(() => {
      engine.reselect(next);
      room.edited(null);
    });
  }

  function handleKeyDown(event: KeyboardEvent): void {
    if (isTextEntry(event.target)) return;
    const key = event.key.toLowerCase();
    const hasCommandKey = event.ctrlKey || event.metaKey;
    const isHistoryShortcut = hasCommandKey && (key === "z" || key === "y");
    if (isHistoryShortcut) {
      event.preventDefault();
      if (!canEditLatest) return;
      if (event.shiftKey || key === "y") room.redo();
      else room.undo();
      return;
    }
    if (hasCommandKey || event.altKey) return;
    if (key === "escape") {
      escape();
      return;
    }
    const zoomControl = ZOOM_KEYS[key];
    if (zoomControl) {
      event.preventDefault();
      stageControls.current?.[zoomControl]();
      return;
    }
    const brushStep = BRUSH_SIZE_KEYS[key];
    if (brushStep !== undefined) {
      setBrush({ ...brush, size: brushSizeStepped(brush.size, brushStep) });
      return;
    }
    const shortcutMode = event.shiftKey ? undefined : MODE_KEYS[key];
    if (!shortcutMode) return;
    event.preventDefault();
    chooseMode(shortcutMode);
  }

  shortcuts.current = handleKeyDown;

  function escape(): void {
    if (viewing) {
      setViewingVersion(null);
      return;
    }
    clearSelection();
  }

  return (
    <article className="cut" aria-label="Cutout session">
      <header className="cut-head">
        <div className="cut-guide" aria-live="polite">
          <span className="kick">{guide.title}</span>
          <p className="cut-instr">{guide.text}</p>
        </div>
        <RatingButtons room={room} viewedVersion={viewing?.version ?? null} />
      </header>
      <AgentBar room={room} />
      <div className="cut-body">
        <Rail
          mode={mode}
          onMode={chooseMode}
          paused={!room.canEdit}
          hasNewVersion={newVersion !== null}
          canUndo={canEditLatest && (engine?.canUndo ?? false)}
          canRedo={canEditLatest && (engine?.canRedo ?? false)}
          onUndo={room.undo}
          onRedo={room.redo}
        />
        <div className="cut-work">
          {engine ? (
            <Stage
              room={room}
              engine={engine}
              mode={mode}
              viewing={viewing}
              wand={wand}
              brush={brush}
              splitPercent={splitPercent}
              intro={intro}
              controls={stageControls}
              onSplit={setSplitPercent}
              onBack={() => setViewingVersion(null)}
            />
          ) : (
            <StagePlaceholder loading={room.loading} />
          )}
          <div className="cut-opts">
            {mode === "wand" && <WandOptions wand={wand} onChange={changeWand} />}
            {mode === "eraser" && <EraserOptions brush={brush} onChange={setBrush} />}
            {mode === "compare" && (
              <CompareOptions>
                <Plate size="sm" variant="outline" disabled={intro.playing} onClick={intro.replay}>
                  Replay before and after
                </Plate>
              </CompareOptions>
            )}
            {mode === "versions" && (
              <VersionsPanel room={room} viewing={viewing} newVersion={newVersion} onView={view} />
            )}
            {mode === "advanced" && <AdvancedPanel key={session.version} room={room} />}
          </div>
        </div>
      </div>
      {room.error && (
        <div className="cut-alert">
          <Correction>
            <span className="cut-grow">{room.error}</span>
            <Plate variant="quiet" onClick={() => void room.reload()}>
              Reload
            </Plate>
          </Correction>
        </div>
      )}
      {room.syncError && (
        <div className="cut-alert">
          <Correction>
            <span className="cut-grow">{room.syncError}</span>
            {room.syncStopped && (
              <Plate variant="quiet" onClick={() => void room.retrySync()}>
                Retry
              </Plate>
            )}
          </Correction>
        </div>
      )}
      <EditsBanner room={room} onLook={lookAt} />
      <DoneFooter room={room} onDone={() => void done()} />
    </article>
  );
}

function StagePlaceholder({ loading }: { loading: boolean }) {
  return (
    <div className="cut-viewport">
      <div className="cut-canvas">
        <div className="cut-stage cut-wait hatch" aria-busy={loading}>
          {loading && <Wait label="Loading the cutout" />}
        </div>
      </div>
    </div>
  );
}

/** The loaded version without edits is what the stage already shows, so it is not a separate view. */
function viewedVersion(room: Room, viewingVersion: number | null): CutoutVersion | null {
  const isLoadedAsIs = viewingVersion === room.loadedVersion && !room.dirty;
  if (viewingVersion === null || isLoadedAsIs) return null;
  return room.session.versions.find((entry) => entry.version === viewingVersion) ?? null;
}

function newAgentVersion(room: Room, seenVersion: number): number | null {
  const { session } = room;
  const latest = session.versions.find((entry) => entry.version === session.version);
  const isUnseenAgentVersion = latest?.author === "agent" && session.version > seenVersion;
  return isUnseenAgentVersion ? session.version : null;
}

function ignoreKey(): void {}

/** In the host's frame the widget is the whole page, so shortcuts work wherever focus sits. */
function useWindowKeys(): { current: (event: KeyboardEvent) => void } {
  const handler = useRef<(event: KeyboardEvent) => void>(ignoreKey);
  useEffect(() => {
    const listener = (event: KeyboardEvent) => handler.current(event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);
  return handler;
}

function isTextEntry(target: EventTarget | null): boolean {
  if (target instanceof HTMLTextAreaElement) return true;
  return target instanceof HTMLInputElement && TEXT_INPUT_TYPES.has(target.type);
}

function useOncePerFrame(): (task: () => void) => void {
  const frame = useRef<number | null>(null);
  const latestTask = useRef<() => void>(() => undefined);
  useEffect(
    () => () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current);
    },
    [],
  );
  return useCallback((task: () => void) => {
    latestTask.current = task;
    if (frame.current !== null) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = null;
      latestTask.current();
    });
  }, []);
}
