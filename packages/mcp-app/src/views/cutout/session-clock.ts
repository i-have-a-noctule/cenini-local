import type { CutoutSession } from "../types";

const MILLISECONDS_PER_MINUTE = 60_000;

export function localExpiryMs(session: CutoutSession, serverNowMs: number, receivedAtMs: number): number {
  const serverAheadByMs = serverNowMs - receivedAtMs;
  return Date.parse(session.expires_at) - serverAheadByMs;
}

/** A replayed view carries the server time of its first send, so the session counts as closed until the room answers. */
export function initialExpiryMs(session: CutoutSession, serverNowMs: number, receivedAtMs: number, isReplayed: boolean): number {
  return isReplayed ? receivedAtMs : localExpiryMs(session, serverNowMs, receivedAtMs);
}

export function minutesLeftAt(localExpiryAtMs: number, localNowMs: number): number {
  return Math.max(0, Math.ceil((localExpiryAtMs - localNowMs) / MILLISECONDS_PER_MINUTE));
}
