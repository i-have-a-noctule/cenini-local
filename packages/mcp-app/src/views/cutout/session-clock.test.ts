import { describe, expect, it } from "vitest";

import type { CutoutSession } from "../types";
import { initialExpiryMs, localExpiryMs, minutesLeftAt } from "./session-clock";

const MINUTE_MS = 60_000;
const SERVER_NOW_MS = Date.parse("2026-11-16T12:00:00Z");

function sessionExpiringIn(minutes: number): CutoutSession {
  return {
    session_id: "cs_1",
    generation_id: "gen_1",
    index: 0,
    state: "open",
    expires_at: new Date(SERVER_NOW_MS + minutes * MINUTE_MS).toISOString(),
    minutes_left: minutes,
    revision: 1,
    version: 1,
    method: null,
    settings: {
      method: "auto",
      edges: "guided",
      decontaminate_px: 0,
      flat_tolerance: 4,
      islands_min_px: 0,
      fill_holes: false,
      feather_px: 0,
    },
    recuts_left: 3,
    max_recuts: 3,
    reopens_left: 1,
    max_reopens: 1,
    image_width: 1,
    image_height: 1,
    agent_active: false,
    versions: [],
  };
}

describe("session clock", () => {
  it("counts the minutes left from the server clock when the local clock runs ahead", () => {
    const localClockAheadMs = 45 * MINUTE_MS;
    const receivedAtMs = SERVER_NOW_MS + localClockAheadMs;

    const expiryMs = localExpiryMs(sessionExpiringIn(20), SERVER_NOW_MS, receivedAtMs);

    expect(minutesLeftAt(expiryMs, receivedAtMs)).toBe(20);
    expect(minutesLeftAt(expiryMs, receivedAtMs + 5 * MINUTE_MS)).toBe(15);
  });

  it("counts the minutes left from the server clock when the local clock runs behind", () => {
    const receivedAtMs = SERVER_NOW_MS - 90 * MINUTE_MS;

    const expiryMs = localExpiryMs(sessionExpiringIn(10), SERVER_NOW_MS, receivedAtMs);

    expect(minutesLeftAt(expiryMs, receivedAtMs + 10 * MINUTE_MS)).toBe(0);
  });

  it("counts a replayed day-old session as closed instead of reading its saved server time", () => {
    const receivedAtMs = SERVER_NOW_MS + 24 * 60 * MINUTE_MS;

    const expiryMs = initialExpiryMs(sessionExpiringIn(20), SERVER_NOW_MS, receivedAtMs, true);

    expect(minutesLeftAt(expiryMs, receivedAtMs)).toBe(0);
  });

  it("trusts the server time of a live view", () => {
    const expiryMs = initialExpiryMs(sessionExpiringIn(20), SERVER_NOW_MS, SERVER_NOW_MS, false);

    expect(minutesLeftAt(expiryMs, SERVER_NOW_MS)).toBe(20);
  });
});
