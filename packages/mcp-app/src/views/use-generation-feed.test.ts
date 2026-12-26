import { afterEach, describe, expect, it, vi } from "vitest";

import { watchStatusFile } from "./use-generation-feed";

const STATUS_URL = "https://cdn.cenini.test/status/b7c1.json?Expires=1&Signature=x";

/** Node's AbortSignal.timeout runs on its own timer, which the fake clock does not move. */
function timeoutOnFakeClock(delayMs: number): AbortSignal {
  const controller = new AbortController();
  setTimeout(() => controller.abort(), delayMs);
  return controller.signal;
}

function statusResponse(states: readonly string[]): Response {
  return Response.json({ jobs: states.map((state, index) => ({ job_id: `job-${index}`, state })) });
}

const STATUS_WATCH_MAX_MS = 6 * 60_000;
const STATUS_POLL_MS = 3000;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("watchStatusFile", () => {
  it("finishes once no job of the batch is running", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => statusResponse(["completed", "failed", "cancelled"])));

    const watched = await watchStatusFile(STATUS_URL, new AbortController().signal);

    expect(watched).toBe("finished");
  });

  it("falls back to the feed after two failed reads in a row", async () => {
    const fetchStatus = vi.fn(async () => new Response(null, { status: 403 }));
    vi.stubGlobal("fetch", fetchStatus);

    const watched = await watchStatusFile(STATUS_URL, new AbortController().signal);

    expect(watched).toBe("fallback");
    expect(fetchStatus).toHaveBeenCalledTimes(2);
  });

  it("keeps watching a running batch for six minutes, then falls back to the feed", async () => {
    vi.useFakeTimers();
    vi.spyOn(AbortSignal, "timeout").mockImplementation(timeoutOnFakeClock);
    vi.stubGlobal("fetch", vi.fn(async () => statusResponse(["running"])));
    const settled = vi.fn();

    void watchStatusFile(STATUS_URL, new AbortController().signal).then(settled);
    await vi.advanceTimersByTimeAsync(STATUS_WATCH_MAX_MS - STATUS_POLL_MS);
    const settledBeforeSixMinutes = settled.mock.calls.length;
    await vi.advanceTimersByTimeAsync(2 * STATUS_POLL_MS);

    expect(settledBeforeSixMinutes).toBe(0);
    expect(settled).toHaveBeenCalledWith("fallback");
  });

  it("sends a simple GET with no header, so no preflight reaches the signed URL", async () => {
    const fetchStatus = vi.fn(async (_url: string, _init: RequestInit) => statusResponse(["completed"]));
    vi.stubGlobal("fetch", fetchStatus);

    await watchStatusFile(STATUS_URL, new AbortController().signal);

    expect(fetchStatus.mock.calls[0]?.[1]).not.toHaveProperty("headers");
  });
});
