import { describe, expect, it } from "vitest";

import { selectionStackOf, type SelectedImage } from "./add-to-box";
import { boxSelectionOf, placeholderSlotsOf, sectionsOf, soleSelectableKey, withRunningJobIds } from "./generations";
import { imageLetter } from "./image-names";
import type { GenerationEntry } from "./types";

function entry(jobId: string, createdAtMs: number): GenerationEntry {
  return {
    job_id: jobId,
    state: "running",
    created_at_ms: createdAtMs,
    elapsed_seconds: 0,
    scene: `scene of ${jobId}`,
    description: "",
    style: null,
    provider: null,
    model: null,
    params: {},
    generation_id: null,
    duration_seconds: null,
    downgrades: [],
    error: null,
    images: [],    sequence: null,

  };
}

const EARLIER = [entry("old-a", 100), entry("old-b", 200)];
const OWN = [entry("own-2", 301), entry("own-1", 300)];
const LATER = [entry("later", 400)];

describe("sectionsOf", () => {
  it("puts the images of the call first, in item order, lettered by position", () => {
    const sections = sectionsOf([...EARLIER, ...OWN, ...LATER], ["own-1", "own-2"]);

    expect(sections.own.map((board) => [board.entry.job_id, board.name])).toEqual([
      ["own-1", "A"],
      ["own-2", "B"],
    ]);
  });

  it("lists only the images made before the call as earlier, newest first", () => {
    const sections = sectionsOf([...EARLIER, ...OWN, ...LATER], ["own-1", "own-2"]);

    expect(sections.earlier.map((board) => board.entry.job_id)).toEqual(["old-b", "old-a"]);
  });

  it("keeps the gallery when the feed no longer lists the images of the call", () => {
    const sections = sectionsOf(EARLIER, ["own-1"]);

    expect(sections.earlier.map((board) => board.entry.job_id)).toEqual(["old-b", "old-a"]);
  });

  it("names a board by its item position when another item is missing", () => {
    const sections = sectionsOf(OWN.slice(0, 1), ["own-1", "own-2"]);

    expect(sections.own.map((board) => board.name)).toEqual(["B"]);
  });

  it("goes on lettering the earlier images after the items of the call", () => {
    const sections = sectionsOf([...EARLIER, ...OWN, ...LATER], ["own-1", "own-2"]);

    expect(sections.earlier.map((board) => board.name)).toEqual(["C", "D"]);
  });

  it("letters an image by its session number, the same in every card", () => {
    const numbered = [{ ...entry("old-a", 100), sequence: 0 }, { ...entry("old-b", 200), sequence: 1 }, { ...entry("own-1", 300), sequence: 2 }];

    const firstCard = sectionsOf(numbered.slice(0, 2), ["old-a", "old-b"]);
    const secondCard = sectionsOf(numbered, ["own-1"]);

    expect(firstCard.own.map((board) => board.name)).toEqual(["A", "B"]);
    expect([...secondCard.own, ...secondCard.earlier].map((board) => board.name)).toEqual(["C", "B", "A"]);
  });

  it("letters past Z as AA, AB", () => {
    expect([imageLetter(0), imageLetter(25), imageLetter(26), imageLetter(27)]).toEqual(["A", "Z", "AA", "AB"]);
  });

  it("shows the whole conversation as its own section for a view without job ids", () => {
    const sections = sectionsOf([...EARLIER, ...LATER], []);

    expect([sections.own.length, sections.earlier.length]).toEqual([3, 0]);
  });
});

describe("boxSelectionOf", () => {
  it("adds the selected images to a box, not the image on show", () => {
    expect(boxSelectionOf(["A2", "A3"], "B")).toEqual(["A2", "A3"]);
  });

  it("adds the image on show when none is selected", () => {
    expect(boxSelectionOf([], "B")).toEqual(["B"]);
  });

  it("adds nothing before any image is shown or selected", () => {
    expect(boxSelectionOf([], null)).toEqual([]);
  });
});

describe("withRunningJobIds", () => {
  it("adds the jobs that run now to the ones seen before", () => {
    const done = { ...entry("own-1", 300), state: "completed" as const };

    expect([...withRunningJobIds(new Set(["old-a"]), [done, entry("own-2", 301)])]).toEqual(["old-a", "own-2"]);
  });

  it("keeps the same set when no new job runs, so nothing renders again", () => {
    const seen = new Set(["own-2"]);

    expect(withRunningJobIds(seen, [entry("own-2", 301)])).toBe(seen);
  });
});

describe("placeholderSlotsOf", () => {
  it("draws one lettered slot for each job of the call the feed has not listed", () => {
    const slots = placeholderSlotsOf(["own-1", "own-2", "own-3"], [entry("own-2", 300)], 0, []);

    expect(slots.map((slot) => [slot.key, slot.name])).toEqual([
      ["own-1", "A"],
      ["own-3", "C"],
    ]);
  });

  it("letters a slot with the session letter its image gets", () => {
    const slots = placeholderSlotsOf(["own-1", "own-2"], [], 8, []);

    expect(slots.map((slot) => slot.name)).toEqual(["I", "J"]);
  });

  it("sizes a slot from the aspect ratio planned at its position, else square", () => {
    const planned = [{ scene: "wide", aspectRatio: "16:9" }];

    const slots = placeholderSlotsOf(["own-1", "own-2"], [], 0, planned);

    expect(slots.map((slot) => slot.width)).toEqual([220, 124]);
  });
});

function finishedEntry(jobId: string, createdAtMs: number): GenerationEntry {
  const image = { index: 0, width: 1, height: 1, media_type: "image/png", thumb_url: `https://cdn/${jobId}`, url: null, path: null, saved: false };
  return { ...entry(jobId, createdAtMs), state: "completed", generation_id: `gen-${jobId}`, images: [image] };
}

function boardsOf(entries: readonly GenerationEntry[], ownJobIds: readonly string[]) {
  const sections = sectionsOf(entries, ownJobIds);
  return [...sections.own, ...sections.earlier];
}

describe("soleSelectableKey", () => {
  it("picks the only finished image of a card", () => {
    const boards = boardsOf([finishedEntry("own-1", 300)], ["own-1"]);

    expect(soleSelectableKey(boards)).toBe(boards[0]?.key);
  });

  it("picks nothing when earlier images give the user a choice", () => {
    const earlier = Array.from({ length: 8 }, (_, position) => finishedEntry(`old-${position}`, position));
    const boards = boardsOf([...earlier, finishedEntry("own-1", 300)], ["own-1"]);

    expect(soleSelectableKey(boards)).toBeNull();
  });

  it("picks nothing while the image still runs", () => {
    expect(soleSelectableKey(boardsOf([entry("own-1", 300)], ["own-1"]))).toBeNull();
  });

  it("picks nothing when the first of several images finishes", () => {
    expect(soleSelectableKey(boardsOf([finishedEntry("own-1", 300), entry("own-2", 301)], ["own-1", "own-2"]))).toBeNull();
  });
});

function selected(cardName: string): SelectedImage {
  return { key: `gen:${cardName}`, cardName, generationId: "gen", index: 0, thumbUrl: `https://cdn/${cardName}` };
}

describe("selectionStackOf", () => {
  it("shows one thumbnail for one image", () => {
    const stack = selectionStackOf([selected("A")]);

    expect([stack.shownImages.length, stack.hiddenCount, stack.label]).toEqual([1, 0, "Images: A"]);
  });

  it("shows three thumbnails and counts the rest of seven images", () => {
    const stack = selectionStackOf(["A", "B", "C", "D", "E", "F", "G"].map(selected));

    expect([stack.shownImages.map((image) => image.cardName), stack.hiddenCount]).toEqual([["A", "B", "C"], 4]);
    expect(stack.label).toBe("Images: A, B, C, D, E, F, G");
  });
});
