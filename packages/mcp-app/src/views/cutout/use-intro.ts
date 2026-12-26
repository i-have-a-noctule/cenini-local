import { useCallback, useEffect, useRef, useState } from "react";

const ORIGINAL_HOLD_MS = 650;
const SWEEP_MS = 1500;
const CUTOUT_HOLD_MS = 450;
const FULL_PERCENT = 100;
const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

export type Intro = { playing: boolean; splitPercent: number; replay: () => void };

/** The original first, then a split that sweeps to the cutout. Plays once per mount when ready. */
export function useIntro(ready: boolean): Intro {
  const [playing, setPlaying] = useState(false);
  const [splitPercent, setSplitPercent] = useState(0);
  const hasPlayed = useRef(false);
  const frame = useRef<number | null>(null);
  const holdTimer = useRef<number | null>(null);

  const stop = useCallback(() => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    if (holdTimer.current !== null) window.clearTimeout(holdTimer.current);
    frame.current = null;
    holdTimer.current = null;
  }, []);

  const replay = useCallback(() => {
    stop();
    if (window.matchMedia(REDUCED_MOTION_QUERY).matches) return;
    setPlaying(true);
    setSplitPercent(0);
    const sweepStart = performance.now() + ORIGINAL_HOLD_MS;
    const step = (now: number) => {
      const progress = Math.min(1, Math.max(0, (now - sweepStart) / SWEEP_MS));
      setSplitPercent(easeInOut(progress) * FULL_PERCENT);
      if (progress < 1) {
        frame.current = requestAnimationFrame(step);
        return;
      }
      frame.current = null;
      holdTimer.current = window.setTimeout(() => setPlaying(false), CUTOUT_HOLD_MS);
    };
    frame.current = requestAnimationFrame(step);
  }, [stop]);

  useEffect(() => {
    if (!ready || hasPlayed.current) return;
    hasPlayed.current = true;
    replay();
  }, [ready, replay]);

  useEffect(() => stop, [stop]);

  return { playing, splitPercent, replay };
}

function easeInOut(progress: number): number {
  return progress < 0.5 ? 2 * progress * progress : 1 - (-2 * progress + 2) ** 2 / 2;
}
