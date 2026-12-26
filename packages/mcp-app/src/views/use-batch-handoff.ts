import { useEffect, useRef } from "react";

import { useHost } from "../host";
import type { CardCapabilities, GenerationEntry } from "./types";
import { generationRef, imageLetter } from "./image-names";
import { isRunning } from "./use-generation-feed";

/**
 * Tells the agent, once, what the batch of this card made. Best effort: some hosts drop the
 * model context without an error, so check_generation stays the agent's certain path. A batch
 * already finished when the card opened (a reopened conversation) sends nothing.
 */
export function useBatchHandoff(
  batchId: string | null,
  ownJobIds: readonly string[],
  firstSequence: number,
  ownEntries: readonly GenerationEntry[],
  toolPrefix: string,
  capabilities: CardCapabilities,
): void {
  const host = useHost();
  const sawRunning = useRef(false);
  const wasSent = useRef(false);

  useEffect(() => {
    if (ownEntries.some(isRunning)) {
      sawRunning.current = true;
      return;
    }
    const isReadyToSend = batchId !== null && sawRunning.current && !wasSent.current && ownEntries.length > 0;
    if (!isReadyToSend) return;
    wasSent.current = true;
    host.tellAgent(handoffText(batchId, ownJobIds, firstSequence, ownEntries, toolPrefix, capabilities)).catch(ignoreDroppedHandoff);
  }, [host, batchId, ownJobIds, firstSequence, ownEntries, toolPrefix, capabilities]);
}

export function handoffText(
  batchId: string,
  ownJobIds: readonly string[],
  firstSequence: number,
  ownEntries: readonly GenerationEntry[],
  toolPrefix: string,
  capabilities: CardCapabilities,
): string {
  const imageLines = ownJobIds.map((jobId, index) => imageLine(firstSequence + index, ownEntries.find((entry) => entry.job_id === jobId)));
  return [`Cenini batch ${batchId} finished.`, ...imageLines, nextStepLine(ownEntries, toolPrefix, capabilities)].join("\n");
}

function nextStepLine(ownEntries: readonly GenerationEntry[], toolPrefix: string, capabilities: CardCapabilities): string {
  if (capabilities.save) {
    return `Pass a ref in any image argument. ${toolPrefix}save_image takes the generation_id inside a ref: gen_<generation_id>#<index>.`;
  }
  const savedPaths = ownEntries.flatMap((entry) => entry.images.flatMap((image) => (image.path == null ? [] : [image.path])));
  if (savedPaths.length === 0) return "No image was saved on this computer.";
  return `Saved to ${savedPaths.join(", ")}`;
}

/** Names each item by the letter the card shows, so "image B" means the same to the user and the agent. */
function imageLine(sequence: number, entry: GenerationEntry | undefined): string {
  const name = `image ${imageLetter(sequence)}`;
  if (entry === undefined) return `${name}: failed: it did not start`;
  if (entry.generation_id === null) return `${name}: failed: ${entry.error ?? "no result"}`;
  const generationId = entry.generation_id;
  const refs = entry.images.map((image) => image.ref ?? generationRef(generationId, image.index));
  return `${name}: ${refs.join(", ")}`;
}

function ignoreDroppedHandoff(): void {}
