import { useEffect, useState } from "react";
import { z } from "zod";

import { failureText, useHost, type CeniniHost } from "../host";
import { readFeedCopy, saveFeedCopy } from "./feed-copy";
import type { GenerationEntry, GenerationsViewData } from "./types";

const FAST_POLL_MS = 2000;
const SLOW_POLL_MS = 5000;
const FAST_POLL_WINDOW_MS = 60000;
const MAX_FAILED_POLLS = 3;
const STATUS_POLL_MS = 3000;
const MAX_FAILED_STATUS_FETCHES = 2;
const MS_PER_MINUTE = 60_000;
const STATUS_WATCH_MAX_MS = 6 * MS_PER_MINUTE;

/** status/<batch_id>.json, written by the server and the worker. It holds no URL and no prompt. */
const batchStatusSchema = z.object({
  jobs: z.array(z.object({ job_id: z.string(), state: z.enum(["running", "completed", "failed", "cancelled"]) })),
});

type StatusWatch = "finished" | "fallback" | "aborted";

type FeedState = {
  entries: GenerationEntry[];
  /** False until a poll succeeds: the entries may be the local copy of an earlier visit. */
  hasPolled: boolean;
  isLoading: boolean;
  isStalled: boolean;
  errorText: string | null;
};

export type GenerationFeed = FeedState & { retry: () => void };

type FeedUpdate = { ok: true; entries: GenerationEntry[] } | { ok: false; errorText: string };

type FeedPoll = {
  host: CeniniHost;
  session: string;
  statusUrl: string | null;
  ownJobIds: readonly string[];
  signal: AbortSignal;
  onUpdate: (update: FeedUpdate, failedPollsInARow: number) => void;
};

/** ownJobIds must keep its identity across renders: a new array restarts the poll loop. */
export function useGenerationFeed(initial: GenerationsViewData, ownJobIds: readonly string[]): GenerationFeed {
  const host = useHost();
  const [feed, setFeed] = useState<FeedState>(() => initialFeed(initial));
  const [pollRound, setPollRound] = useState(0);
  const batchId = "batch_id" in initial ? initial.batch_id : null;
  const statusUrl = "status_url" in initial ? (initial.status_url ?? null) : null;

  useEffect(() => {
    const unmount = new AbortController();
    void pollFeed({
      host,
      session: initial.session,
      statusUrl,
      ownJobIds,
      signal: AbortSignal.any([unmount.signal, host.teardownSignal]),
      onUpdate: (update, failedPollsInARow) => {
        if (update.ok && batchId) saveFeedCopy(batchId, ownEntriesOf(update.entries, ownJobIds));
        setFeed((current) => nextFeed(current, update, failedPollsInARow));
      },
    });
    return () => unmount.abort();
  }, [host, initial.session, batchId, statusUrl, ownJobIds, pollRound]);

  function retry(): void {
    setFeed((current) => ({ ...current, isStalled: false, errorText: null }));
    setPollRound((round) => round + 1);
  }

  return { ...feed, retry };
}

/**
 * With a status file, the feed is read twice: once for the entries the card draws, once for the
 * images when every job ended. Between the two, the card reads the file, which runs no Lambda.
 * A missing or unreachable file falls back to polling the feed.
 */
async function pollFeed(poll: FeedPoll): Promise<void> {
  const isDone = poll.statusUrl !== null && (await isDoneThroughStatusFile(poll, poll.statusUrl));
  if (!isDone) await pollFeedTool(poll);
}

/** True when the batch ended or the card closed; false sends the card back to feed polling. */
async function isDoneThroughStatusFile(poll: FeedPoll, statusUrl: string): Promise<boolean> {
  const { host, session, ownJobIds, signal, onUpdate } = poll;
  const started = await fetchFeed(host, session);
  if (signal.aborted || !started.ok) return signal.aborted;
  onUpdate(started, 0);
  if (!hasWatchedRunningJob(started.entries, ownJobIds)) return true;
  if ((await watchStatusFile(statusUrl, signal)) !== "finished") return signal.aborted;
  const finished = await fetchFeed(host, session);
  if (signal.aborted || !finished.ok) return signal.aborted;
  onUpdate(finished, 0);
  return !hasWatchedRunningJob(finished.entries, ownJobIds);
}

export async function watchStatusFile(statusUrl: string, signal: AbortSignal): Promise<StatusWatch> {
  const watchStartedAtMs = Date.now();
  let failedFetchesInARow = 0;
  while (!signal.aborted) {
    if (Date.now() - watchStartedAtMs > STATUS_WATCH_MAX_MS) return "fallback";
    const batchStatus = await fetchBatchStatus(statusUrl, signal);
    failedFetchesInARow = batchStatus ? 0 : failedFetchesInARow + 1;
    if (failedFetchesInARow >= MAX_FAILED_STATUS_FETCHES) return "fallback";
    if (batchStatus?.jobs.every((job) => job.state !== "running")) return "finished";
    await pause(STATUS_POLL_MS, signal);
  }
  return "aborted";
}

/** A simple CORS GET with no header and no credential: a preflight carries no signature, so CloudFront would refuse it. */
async function fetchBatchStatus(statusUrl: string, signal: AbortSignal): Promise<z.infer<typeof batchStatusSchema> | null> {
  try {
    const response = await fetch(statusUrl, { cache: "no-store", signal });
    if (!response.ok) return null;
    const parsed = batchStatusSchema.safeParse(await response.json());
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

async function pollFeedTool({ host, session, ownJobIds, signal, onUpdate }: FeedPoll): Promise<void> {
  const pollingStartedAtMs = Date.now();
  let failedPollsInARow = 0;
  while (!signal.aborted) {
    const update = await fetchFeed(host, session);
    if (signal.aborted) return;
    failedPollsInARow = update.ok ? 0 : failedPollsInARow + 1;
    onUpdate(update, failedPollsInARow);
    const shouldPollAgain = update.ok ? hasWatchedRunningJob(update.entries, ownJobIds) : failedPollsInARow < MAX_FAILED_POLLS;
    if (!shouldPollAgain) return;
    await pause(pollDelayMs(Date.now() - pollingStartedAtMs), signal);
  }
}

async function fetchFeed(host: CeniniHost, session: string): Promise<FeedUpdate> {
  try {
    const feedView = await host.callCenini("generation_feed", { session }, "generations");
    return { ok: true, entries: entriesOf(feedView) };
  } catch (error) {
    return { ok: false, errorText: failureText(error) };
  }
}

function pollDelayMs(pollingForMs: number): number {
  return pollingForMs < FAST_POLL_WINDOW_MS ? FAST_POLL_MS : SLOW_POLL_MS;
}

async function pause(delayMs: number, signal: AbortSignal): Promise<void> {
  const wakeSignal = AbortSignal.any([signal, AbortSignal.timeout(delayMs)]);
  if (wakeSignal.aborted) return;
  await new Promise((resolve) => wakeSignal.addEventListener("abort", resolve, { once: true }));
}

/** A started batch has no entries of its own; the copy from an earlier visit paints until the first poll replaces it. */
function initialFeed(initial: GenerationsViewData): FeedState {
  const entries = "batch_id" in initial ? readFeedCopy(initial.batch_id) : entriesOf(initial);
  return { entries, hasPolled: false, isLoading: true, isStalled: false, errorText: null };
}

function nextFeed(current: FeedState, update: FeedUpdate, failedPollsInARow: number): FeedState {
  if (!update.ok) {
    const isStalled = failedPollsInARow >= MAX_FAILED_POLLS;
    return { ...current, isLoading: false, isStalled, errorText: update.errorText };
  }
  return { entries: update.entries, hasPolled: true, isLoading: false, isStalled: false, errorText: null };
}

function entriesOf(generationsView: GenerationsViewData): GenerationEntry[] {
  return "entries" in generationsView ? generationsView.entries : [];
}

function ownEntriesOf(entries: readonly GenerationEntry[], ownJobIds: readonly string[]): GenerationEntry[] {
  return entries.filter((entry) => ownJobIds.includes(entry.job_id));
}

function hasWatchedRunningJob(entries: readonly GenerationEntry[], ownJobIds: readonly string[]): boolean {
  const watchesEveryJob = ownJobIds.length === 0;
  return entries.some((entry) => isRunning(entry) && (watchesEveryJob || ownJobIds.includes(entry.job_id)));
}

export function isRunning(entry: GenerationEntry): boolean {
  return entry.state === "running";
}
