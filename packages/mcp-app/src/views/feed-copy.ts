import type { GenerationEntry } from "./types";

const STORAGE_KEY = "cenini.feed-copy.v1";
const RECORD_VERSION = 1;
const MAX_AGE_MS = 48 * 60 * 60 * 1000;
const MAX_BATCHES = 20;
const DATA_URL_PREFIX = "data:";

type CopiedBatch = { saved_at_ms: number; entries: GenerationEntry[] };

type FeedCopyRecord = { version: typeof RECORD_VERSION; batches: Record<string, CopiedBatch> };

/** The entries this device last saw for a batch, or none when the copy is missing, stale or unreadable. */
export function readFeedCopy(batchId: string, nowMs = Date.now()): GenerationEntry[] {
  const batch = loadRecord().batches[batchId];
  if (!batch || !isFresh(batch, nowMs)) return [];
  return batch.entries.every(isEntryShape) ? batch.entries : [];
}

export function saveFeedCopy(batchId: string, entries: readonly GenerationEntry[], nowMs = Date.now()): void {
  if (entries.length === 0) return;
  const savedBatches: [string, CopiedBatch][] = [
    [batchId, { saved_at_ms: nowMs, entries: entries.map(withoutInlineThumbs) }],
    ...Object.entries(loadRecord().batches).filter(([savedBatchId, batch]) => savedBatchId !== batchId && isFresh(batch, nowMs)),
  ];
  const newestBatches = savedBatches.sort(([, left], [, right]) => right.saved_at_ms - left.saved_at_ms).slice(0, MAX_BATCHES);
  writeRecord({ version: RECORD_VERSION, batches: Object.fromEntries(newestBatches) });
}

/** A local server inlines each thumbnail as base64; a slot of the same size is enough for the copy, and storage stays small. */
function withoutInlineThumbs(entry: GenerationEntry): GenerationEntry {
  const images = entry.images.map((image) => (image.thumb_url?.startsWith(DATA_URL_PREFIX) ? { ...image, thumb_url: null } : image));
  return { ...entry, images };
}

function loadRecord(): FeedCopyRecord {
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "null");
    return isRecordShape(stored) ? stored : emptyRecord();
  } catch {
    return emptyRecord();
  }
}

/** A sandbox may block storage or run out of quota; the card then works as if it had no copy. */
function writeRecord(record: FeedCopyRecord): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(record));
  } catch {
    return;
  }
}

function emptyRecord(): FeedCopyRecord {
  return { version: RECORD_VERSION, batches: {} };
}

function isFresh(batch: CopiedBatch, nowMs: number): boolean {
  return nowMs - batch.saved_at_ms < MAX_AGE_MS;
}

function isRecordShape(stored: unknown): stored is FeedCopyRecord {
  if (!isObject(stored) || stored.version !== RECORD_VERSION || !isObject(stored.batches)) return false;
  return Object.values(stored.batches).every(isBatchShape);
}

function isBatchShape(batch: unknown): batch is CopiedBatch {
  return isObject(batch) && typeof batch.saved_at_ms === "number" && Array.isArray(batch.entries);
}

/** Checks the fields the card reads; the copy is one this card wrote, so no full schema is needed. */
function isEntryShape(entry: unknown): entry is GenerationEntry {
  if (!isObject(entry) || !Array.isArray(entry.images) || !Array.isArray(entry.downgrades) || !isObject(entry.params)) return false;
  const hasJobFields = typeof entry.job_id === "string" && typeof entry.state === "string" && typeof entry.created_at_ms === "number";
  return hasJobFields && entry.images.every(isImageShape);
}

function isImageShape(image: unknown): boolean {
  return isObject(image) && typeof image.index === "number" && (typeof image.thumb_url === "string" || image.thumb_url === null);
}

function isObject(candidate: unknown): candidate is Record<string, unknown> {
  return typeof candidate === "object" && candidate !== null && !Array.isArray(candidate);
}
