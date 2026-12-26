import { useEffect, useRef, useState } from "react";

import { CeniniToolError, CutoutPixelsError, CutoutRoomError, MaskTooLargeError, MissingViewDataError } from "../../errors";
import { useHost, type ToolArguments } from "../../host";
import type { AgentWork, CutoutRating, CutoutSession, CutoutSettings, CutoutViewData } from "../types";
import { CutoutEngine, writeMaskPixels } from "./engine";
import { initialExpiryMs, localExpiryMs, minutesLeftAt } from "./session-clock";

const STATUS_POLL_MS = 3000;
const AGENT_WORK_POLL_MS = 1500;
const MAX_FAILED_POLLS = 3;
export const SESSION_MINUTES = 30;
const CLOCK_TICK_MS = 1000;
const ROOM_TOOL = "cutout_room";
const MASK_MEDIA_TYPE = "image/png";
const MAX_MASK_BYTES = 2 * 1024 * 1024;
const BYTES_PER_BASE64_BLOCK = 3;
const BASE64_CHARS_PER_BLOCK = 4;
const MAX_MASK_BASE64_CHARS = Math.ceil(MAX_MASK_BYTES / BYTES_PER_BASE64_BLOCK) * BASE64_CHARS_PER_BLOCK;
const MAX_MASK_DATA_URL_CHARS = `data:${MASK_MEDIA_TYPE};base64,`.length + MAX_MASK_BASE64_CHARS;
const ROOM_FAILED_TEXT = "Cenini did not answer. Reload to try again.";

type RoomAction = "save" | "switch" | "recut" | "restore" | "rate" | "finish" | "reopen";

type Outcome<Result> = { ok: true; result: Result } | { ok: false };

type TrackedSession = { session: CutoutSession; localExpiryMs: number };

type SyncState = { failedPolls: number; errorText: string | null };

export type Room = {
  session: CutoutSession;
  engine: CutoutEngine | null;
  editRevision: number;
  loadedVersion: number | null;
  loading: boolean;
  isOpen: boolean;
  canReopen: boolean;
  canEdit: boolean;
  minutesLeft: number;
  dirty: boolean;
  agentVersion: number | null;
  agentWork: AgentWork | null;
  busy: RoomAction | null;
  notice: string | null;
  error: string | null;
  syncError: string | null;
  syncStopped: boolean;
  edited(notice: string | null): void;
  undo(): void;
  redo(): void;
  discard(): void;
  reload(): Promise<void>;
  retrySync(): Promise<void>;
  saveMask(): Promise<boolean>;
  saveMine(): Promise<boolean>;
  switchToLatest(): Promise<boolean>;
  recut(changes: Partial<CutoutSettings>): Promise<boolean>;
  restore(version: number): Promise<boolean>;
  rate(version: number, rating: CutoutRating | null): Promise<boolean>;
  finish(): Promise<number | null>;
  reopen(): Promise<CutoutSession | null>;
};

export function useRoom(initial: CutoutViewData, isReplayed: boolean): Room {
  const host = useHost();
  const sessionId = initial.session.session_id;
  const [tracked, setTracked] = useState<TrackedSession>(() => ({
    session: initial.session,
    localExpiryMs: initialExpiryMs(initial.session, initial.now_ms, Date.now(), isReplayed),
  }));
  const [engine, setEngine] = useState<CutoutEngine | null>(null);
  const [loadedVersion, setLoadedVersion] = useState<number | null>(null);
  const [editRevision, setEditRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [pixelsFailed, setPixelsFailed] = useState(false);
  const [busy, setBusy] = useState<RoomAction | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sync, setSync] = useState<SyncState>({ failedPolls: 0, errorText: null });
  const engineRef = useRef<CutoutEngine | null>(null);
  const latestLoad = useRef(0);
  const pollInFlight = useRef(false);
  const now = useClock(host.teardownSignal);

  const { session } = tracked;
  const minutesLeft = minutesLeftAt(tracked.localExpiryMs, now);
  const isOpen = session.state === "open" && minutesLeft > 0;
  const canReopen = !isOpen && session.state !== "done" && session.reopens_left > 0;
  const agentWork = session.agent_work ?? null;
  const canEdit = isOpen && !loading && busy === null && agentWork === null;
  const dirty = engine?.hasEdits ?? false;
  const hasNewerVersion = loadedVersion !== null && session.version > loadedVersion;
  const agentVersion = dirty && hasNewerVersion ? session.version : null;
  const pollMs = agentWork === null ? STATUS_POLL_MS : AGENT_WORK_POLL_MS;
  const syncStopped = sync.failedPolls >= MAX_FAILED_POLLS;
  const isIdle = isOpen && !loading && !pixelsFailed && busy === null;
  const showsOlderVersion = loadedVersion !== null && session.version !== loadedVersion;
  const needsLatestPixels = isIdle && !dirty && showsOlderVersion;

  function callRoom(args: ToolArguments): Promise<CutoutViewData> {
    return host.callCenini(ROOM_TOOL, { session_id: sessionId, ...args }, "cutout");
  }

  function acceptView(view: CutoutViewData, receivedAtMs: number): void {
    setTracked((current) => (view.session.revision >= current.session.revision ? trackedSession(view, receivedAtMs) : current));
  }

  function installEngine(next: CutoutEngine, version: number): void {
    engineRef.current = next;
    setEngine(next);
    setLoadedVersion(version);
  }

  async function loadPixels(): Promise<void> {
    const loadNumber = ++latestLoad.current;
    setLoading(true);
    try {
      const opened = await callRoom({ action: "open" });
      const receivedAtMs = Date.now();
      const pixels = opened.source && opened.mask ? await decodeRoomPixels(opened.source, opened.mask) : null;
      if (loadNumber !== latestLoad.current) return;
      acceptView(opened, receivedAtMs);
      setPixelsFailed(false);
      if (pixels) adoptPixels(pixels, opened.session.version);
    } catch (loadError) {
      if (loadNumber !== latestLoad.current) return;
      setPixelsFailed(true);
      setError(errorText(loadError));
    } finally {
      if (loadNumber === latestLoad.current) setLoading(false);
    }
  }

  function adoptPixels(pixels: RoomPixels, version: number): void {
    const current = engineRef.current;
    if (!current) {
      installEngine(new CutoutEngine(pixels.source, pixels.mask), version);
      return;
    }
    if (current.hasEdits) return;
    current.adoptMask(pixels.mask);
    setLoadedVersion(version);
    setEditRevision((revision) => revision + 1);
  }

  async function attempt<Result>(action: RoomAction, write: () => Promise<Result>): Promise<Outcome<Result>> {
    setBusy(action);
    setError(null);
    try {
      return { ok: true, result: await write() };
    } catch (writeError) {
      setError(errorText(writeError));
      return { ok: false };
    } finally {
      setBusy(null);
    }
  }

  async function perform(action: RoomAction, write: () => Promise<void>): Promise<boolean> {
    return (await attempt(action, write)).ok;
  }

  async function pollStatus(): Promise<void> {
    if (pollInFlight.current) return;
    pollInFlight.current = true;
    try {
      const status = await callRoom({ action: "status", since_revision: session.revision });
      acceptView(status, Date.now());
      setSync({ failedPolls: 0, errorText: null });
    } catch (pollError) {
      setSync((current) => ({ failedPolls: current.failedPolls + 1, errorText: errorText(pollError) }));
    } finally {
      pollInFlight.current = false;
    }
  }

  useEffect(() => {
    void loadPixels();
  }, [sessionId]);

  useEffect(() => {
    if (needsLatestPixels) void loadPixels();
  }, [needsLatestPixels]);

  useEffect(() => {
    if (!isOpen) setError(null);
  }, [isOpen]);

  useEffect(() => {
    const signal = host.teardownSignal;
    if (!isOpen || syncStopped || signal.aborted) return;
    const timer = window.setInterval(() => void pollStatus(), pollMs);
    const stopPolling = () => window.clearInterval(timer);
    signal.addEventListener("abort", stopPolling, { once: true });
    return () => {
      stopPolling();
      signal.removeEventListener("abort", stopPolling);
    };
  }, [isOpen, syncStopped, session.revision, pollMs, host.teardownSignal]);

  function edited(nextNotice: string | null): void {
    setEditRevision((revision) => revision + 1);
    setNotice(nextNotice);
  }

  async function sendMask(baseVersion: number): Promise<number | null> {
    if (!engine) return null;
    const sentMask = engine.maskSnapshot();
    const maskUrl = maskDataUrl(sentMask, engine.width, engine.height);
    if (maskUrl.length > MAX_MASK_DATA_URL_CHARS) throw new MaskTooLargeError();
    const saved = await callRoom({ action: "save_mask", expected_version: baseVersion, mask: maskUrl });
    const writtenVersion = saved.session.version;
    engine.markSaved(sentMask);
    setLoadedVersion(writtenVersion);
    acceptView(saved, Date.now());
    edited(`Saved as v${writtenVersion}`);
    return writtenVersion;
  }

  async function saveOn(baseVersion: number): Promise<boolean> {
    return (await attempt("save", () => sendMask(baseVersion))).ok;
  }

  /** Loads the latest saved mask into the editor; unsaved edits stay one Undo away. */
  async function adoptLatest(): Promise<number | null> {
    if (!engine) return null;
    const opened = await callRoom({ action: "open" });
    if (!opened.mask) return null;
    engine.adoptMask(await decodePixels(opened.mask));
    setLoadedVersion(opened.session.version);
    acceptView(opened, Date.now());
    setEditRevision((revision) => revision + 1);
    return opened.session.version;
  }

  async function switchToLatest(): Promise<void> {
    const adoptedVersion = await adoptLatest();
    if (adoptedVersion !== null) setNotice(`Switched to v${adoptedVersion}. Undo brings your edits back.`);
  }

  async function recutWith(changes: Partial<CutoutSettings>): Promise<void> {
    const recut = await callRoom({ action: "adjust", expected_version: session.version, ...changes });
    acceptView(recut, Date.now());
    await adoptLatest();
    setNotice(`Re-cut ready as v${recut.session.version}. ${recut.session.recuts_left} re-cuts left.`);
  }

  async function rateVersion(version: number, rating: CutoutRating | null): Promise<void> {
    const rated = await callRoom({ action: "rate", version, ...(rating === null ? {} : { rating }) });
    acceptView(rated, Date.now());
  }

  /** Unsaved edits are saved on top of the latest version first, so the agent gets what the person sees. */
  async function finishSession(): Promise<number | null> {
    let shownVersion = loadedVersion ?? session.version;
    if (dirty) {
      const saved = await attempt("save", () => sendMask(session.version));
      if (!saved.ok || saved.result === null) return null;
      shownVersion = saved.result;
    }
    const finished = await attempt("finish", () => callRoom({ action: "finish", expected_version: shownVersion }));
    if (!finished.ok) return null;
    acceptView(finished.result, Date.now());
    return finished.result.session.version;
  }

  /** The session is open on the server once the reply arrives, so a pixel failure keeps the open view and Reload recovers it. */
  async function reopenSession(): Promise<CutoutSession | null> {
    const reopened = await attempt("reopen", () => callRoom({ action: "reopen" }));
    if (!reopened.ok) return null;
    const view = reopened.result;
    acceptView(view, Date.now());
    setSync({ failedPolls: 0, errorText: null });
    if (view.source && view.mask) await adoptReopenedPixels(view.source, view.mask, view.session.version);
    else await loadPixels();
    return view.session;
  }

  async function adoptReopenedPixels(sourceUrl: string, maskUrl: string, version: number): Promise<void> {
    setLoading(true);
    try {
      adoptPixels(await decodeRoomPixels(sourceUrl, maskUrl), version);
      setPixelsFailed(false);
    } catch (decodeError) {
      setPixelsFailed(true);
      setError(errorText(decodeError));
    } finally {
      setLoading(false);
    }
  }

  async function restoreVersion(version: number): Promise<void> {
    const restored = await callRoom({ action: "restore", expected_version: session.version, version });
    acceptView(restored, Date.now());
    await adoptLatest();
    setNotice(`v${version} is current again as v${restored.session.version}.`);
  }

  return {
    session,
    engine,
    editRevision,
    loadedVersion,
    loading,
    isOpen,
    canReopen,
    canEdit,
    minutesLeft,
    dirty,
    agentVersion,
    agentWork,
    busy,
    notice,
    error,
    syncError: sync.errorText,
    syncStopped,
    edited,
    undo: () => {
      if (canEdit && engine?.undo()) edited(null);
    },
    redo: () => {
      if (canEdit && engine?.redo()) edited(null);
    },
    discard: () => {
      engine?.discard();
      edited("Edits discarded. Undo brings them back.");
    },
    reload: async () => {
      setError(null);
      await loadPixels();
    },
    retrySync: async () => {
      setSync({ failedPolls: 0, errorText: null });
      await pollStatus();
    },
    saveMask: () => saveOn(loadedVersion ?? session.version),
    saveMine: () => saveOn(session.version),
    switchToLatest: () => perform("switch", switchToLatest),
    recut: (changes) => perform("recut", () => recutWith(changes)),
    restore: (version) => perform("restore", () => restoreVersion(version)),
    rate: (version, rating) => perform("rate", () => rateVersion(version, rating)),
    finish: finishSession,
    reopen: reopenSession,
  };
}

function useClock(teardownSignal: AbortSignal): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (teardownSignal.aborted) return;
    const timer = window.setInterval(() => setNow(Date.now()), CLOCK_TICK_MS);
    const stopClock = () => window.clearInterval(timer);
    teardownSignal.addEventListener("abort", stopClock, { once: true });
    return () => {
      stopClock();
      teardownSignal.removeEventListener("abort", stopClock);
    };
  }, [teardownSignal]);
  return now;
}

function trackedSession(view: CutoutViewData, receivedAtMs: number): TrackedSession {
  return { session: view.session, localExpiryMs: localExpiryMs(view.session, view.now_ms, receivedAtMs) };
}

function errorText(error: unknown): string {
  const isToolMessage = error instanceof CeniniToolError && !(error instanceof MissingViewDataError);
  const isPersonFacing = isToolMessage || error instanceof CutoutRoomError;
  return isPersonFacing ? error.message : ROOM_FAILED_TEXT;
}

type RoomPixels = { source: ImageData; mask: ImageData };

async function decodeRoomPixels(sourceUrl: string, maskUrl: string): Promise<RoomPixels> {
  const [source, mask] = await Promise.all([decodePixels(sourceUrl), decodePixels(maskUrl)]);
  return { source, mask };
}

async function decodePixels(dataUrl: string): Promise<ImageData> {
  const image = new Image();
  image.src = dataUrl;
  try {
    await image.decode();
  } catch {
    throw new CutoutPixelsError();
  }
  const context = canvasContext(image.naturalWidth, image.naturalHeight);
  context.drawImage(image, 0, 0);
  return context.getImageData(0, 0, image.naturalWidth, image.naturalHeight);
}

function maskDataUrl(mask: Uint8ClampedArray, width: number, height: number): string {
  const context = canvasContext(width, height);
  const maskPixels = context.createImageData(width, height);
  writeMaskPixels(mask, maskPixels);
  context.putImageData(maskPixels, 0, 0);
  return context.canvas.toDataURL(MASK_MEDIA_TYPE);
}

function canvasContext(width: number, height: number): CanvasRenderingContext2D {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new CutoutPixelsError();
  return context;
}
