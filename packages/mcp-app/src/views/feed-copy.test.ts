import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { readFeedCopy, saveFeedCopy } from "./feed-copy";
import type { GenerationEntry } from "./types";

const HOUR_MS = 60 * 60 * 1000;
const NOW_MS = 1_000 * HOUR_MS;

function entry(jobId: string): GenerationEntry {
  return {
    job_id: jobId,
    state: "completed",
    created_at_ms: 1,
    elapsed_seconds: 0,
    scene: "a fox",
    description: "",
    style: null,
    provider: null,
    model: null,
    params: {},
    generation_id: "gen",
    duration_seconds: null,
    downgrades: [],
    error: null,
    images: [{ index: 0, width: 1, height: 1, media_type: "image/png", thumb_url: "https://cdn/x", url: null, path: null, saved: false }],    sequence: null,

  };
}

function memoryStorage(): Pick<Storage, "getItem" | "setItem"> {
  const stored = new Map<string, string>();
  return {
    getItem: (key) => stored.get(key) ?? null,
    setItem: (key, text) => void stored.set(key, text),
  };
}

describe("feed copy", () => {
  beforeEach(() => vi.stubGlobal("window", { localStorage: memoryStorage() }));
  afterEach(() => vi.unstubAllGlobals());

  it("reads back the entries saved for a batch", () => {
    saveFeedCopy("batch-1", [entry("job-1")], NOW_MS);

    expect(readFeedCopy("batch-1", NOW_MS)).toEqual([entry("job-1")]);
  });

  it("drops a copy 48 hours after it was saved", () => {
    saveFeedCopy("batch-1", [entry("job-1")], NOW_MS);

    expect(readFeedCopy("batch-1", NOW_MS + 48 * HOUR_MS)).toEqual([]);
  });

  it("keeps only the 20 newest batches", () => {
    for (let batchNumber = 0; batchNumber < 21; batchNumber++) {
      saveFeedCopy(`batch-${batchNumber}`, [entry("job")], NOW_MS + batchNumber);
    }

    expect(readFeedCopy("batch-0", NOW_MS + 21)).toEqual([]);
    expect(readFeedCopy("batch-1", NOW_MS + 21)).toHaveLength(1);
  });

  it("drops inline thumbnails and keeps the slot", () => {
    const inlineEntry = entry("job-1");
    inlineEntry.images[0].thumb_url = "data:image/webp;base64,AAAA";

    saveFeedCopy("batch-1", [inlineEntry], NOW_MS);

    expect(readFeedCopy("batch-1", NOW_MS)[0].images[0].thumb_url).toBeNull();
  });

  it("returns no copy for a broken record", () => {
    window.localStorage.setItem("cenini.feed-copy.v1", "{not json");

    expect(readFeedCopy("batch-1", NOW_MS)).toEqual([]);
  });

  it("returns no copy when storage is blocked", () => {
    const blockedStorage = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } };
    vi.stubGlobal("window", { localStorage: blockedStorage });

    saveFeedCopy("batch-1", [entry("job-1")], NOW_MS);

    expect(readFeedCopy("batch-1", NOW_MS)).toEqual([]);
  });

  it("returns no copy when an entry lacks the fields the card reads", () => {
    const record = { version: 1, batches: { "batch-1": { saved_at_ms: NOW_MS, entries: [{ job_id: "job-1" }] } } };
    window.localStorage.setItem("cenini.feed-copy.v1", JSON.stringify(record));

    expect(readFeedCopy("batch-1", NOW_MS)).toEqual([]);
  });
});
