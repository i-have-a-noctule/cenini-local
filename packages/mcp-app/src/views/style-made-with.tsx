import { useEffect, useState } from "react";

import { failureText, useHost, type CeniniHost, type ToolArguments } from "../host";
import { Board, Thumb } from "../kit/canvas";
import { Icon } from "../kit/plate";
import type { StyleCandidate, StyleReference, StyleViewData } from "./types";

const MADE_WITH_BOARD_WIDTH = 72;
const MADE_WITH_BOARD_HEIGHT = 96;

export type AddedReference = { scene: string; referenceId: string | null };

export type MadeWith = {
  candidates: StyleCandidate[];
  freeSlots: number;
  isOpen: boolean;
  isBusy: boolean;
  added: AddedReference | null;
  failure: string | null;
  toggle: () => void;
  add: (candidate: StyleCandidate) => Promise<void>;
  undo: () => Promise<void>;
};

export function useMadeWith(detail: StyleViewData, onChange: (detail: StyleViewData) => void): MadeWith {
  const host = useHost();
  const { style, max_references: maxReferences } = detail;
  const candidates = style.made_with;
  const freeSlots = Math.max(0, maxReferences - style.references.length);
  const [isOpen, setIsOpen] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [added, setAdded] = useState<AddedReference | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const canAdd = candidates.length > 0 && freeSlots > 0;

  useEffect(() => {
    if (!canAdd) setIsOpen(false);
  }, [canAdd]);

  async function callStyleCard(args: ToolArguments): Promise<StyleViewData | null> {
    setIsBusy(true);
    setFailure(null);
    try {
      return await host.callCenini("style_card", { slug: style.slug, ...args }, "style");
    } catch (error) {
      setFailure(failureText(error));
      return null;
    } finally {
      setIsBusy(false);
    }
  }

  async function add(candidate: StyleCandidate) {
    const next = await callStyleCard({
      action: "add_reference",
      generation_id: candidate.generation_id,
      index: candidate.index,
    });
    if (!next) return;
    const referenceId = newReferenceId(style.references, next.style.references);
    setAdded({ scene: candidate.scene, referenceId });
    onChange(next);
    if (referenceId) void tellAgent(host, addedText(style.slug, candidate, referenceId));
  }

  async function undo() {
    if (!added?.referenceId) return;
    const next = await callStyleCard({ action: "remove_reference", reference_id: added.referenceId });
    if (!next) return;
    void tellAgent(host, `The user removed reference ${added.referenceId} from style '${style.slug}' again.`);
    setAdded(null);
    onChange(next);
  }

  return {
    candidates,
    freeSlots,
    isOpen: isOpen && canAdd,
    isBusy,
    added,
    failure,
    toggle: () => setIsOpen((current) => !current),
    add,
    undo,
  };
}

/**
 * The add appends its reference last, so the newest unknown id is ours even when the agent added
 * one since the card was drawn. Null when the server returned a reference the style already held.
 */
export function newReferenceId(before: StyleReference[], after: StyleReference[]): string | null {
  const knownIds = new Set(before.map((reference) => reference.reference_id));
  const newIds = after.map((reference) => reference.reference_id).filter((referenceId) => !knownIds.has(referenceId));
  return newIds.at(-1) ?? null;
}

function addedText(slug: string, candidate: StyleCandidate, referenceId: string): string {
  return (
    `The user added image ${candidate.index} of generation ${candidate.generation_id} ` +
    `to style '${slug}' as reference ${referenceId}.`
  );
}

async function tellAgent(host: CeniniHost, text: string) {
  await host.tellAgent(text).catch(() => undefined);
}

export function MadeWithBoard({ madeWith, styleName }: { madeWith: MadeWith; styleName: string }) {
  const { candidates, freeSlots, isOpen } = madeWith;
  if (candidates.length === 0 || freeSlots === 0) return null;
  return (
    <Board name="add" width={MADE_WITH_BOARD_WIDTH} height={MADE_WITH_BOARD_HEIGHT}>
      <button
        type="button"
        className="cv-frame lib-plus"
        aria-expanded={isOpen}
        aria-label={`Add pictures you made with ${styleName} as references (${candidates.length} to choose from)`}
        onClick={madeWith.toggle}
      >
        <Icon name={isOpen ? "x" : "plus"} />
        <span className="m">{isOpen ? "close" : `${candidates.length} made`}</span>
      </button>
    </Board>
  );
}

export function MadeWithTray({ madeWith, styleName }: { madeWith: MadeWith; styleName: string }) {
  return (
    <div className="lib-tray" role="group" aria-label={`Made with ${styleName}`}>
      <div className="lib-tray-head">
        <span className="kick">Made with {styleName}</span>
        <span className="m mut">Click a picture to add it · {madeWith.freeSlots} free</span>
      </div>
      <div className="lib-tray-row">
        {madeWith.candidates.map((candidate) => (
          <button
            key={`${candidate.generation_id}#${candidate.index}`}
            type="button"
            className="lib-tray-item"
            title={`Add ${candidate.scene}`}
            disabled={madeWith.isBusy}
            onClick={() => void madeWith.add(candidate)}
          >
            <Thumb url={candidate.thumb_url} />
            <span className="lib-tray-plus" aria-hidden="true">
              <Icon name="plus" />
            </span>
            <span className="sr">Add {candidate.scene} as a reference</span>
          </button>
        ))}
      </div>
    </div>
  );
}
