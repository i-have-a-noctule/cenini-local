import { describe, expect, it } from "vitest";

import { CutoutEngine, UNDO_STEPS, wandSelection, type PixelBuffer, type Point } from "./engine";

const CHANNELS_PER_PIXEL = 4;
const OPAQUE = 255;
const WHITE = [255, 255, 255];
const NEAR_WHITE = [240, 240, 240];
const BLACK = [0, 0, 0];
const KEPT = 255;
const REMOVED = 0;

function pixels(width: number, colors: number[][]): PixelBuffer {
  const data = new Uint8ClampedArray(colors.length * CHANNELS_PER_PIXEL);
  colors.forEach((color, index) => data.set([...color, OPAQUE], index * CHANNELS_PER_PIXEL));
  return { width, height: colors.length / width, data };
}

function solid(width: number, height: number, color: number[]): PixelBuffer {
  return pixels(width, Array.from({ length: width * height }, () => color));
}

function oneByOneSeparately(source: PixelBuffer, seeds: Point[], contiguous: boolean): number[] {
  const union = new Uint8Array(source.width * source.height);
  for (const seed of seeds) {
    wandSelection(source, [seed], { tolerance: 24, contiguous }).forEach((picked, index) => {
      union[index] ||= picked;
    });
  }
  return Array.from(union);
}

const STRIPES = pixels(5, [WHITE, NEAR_WHITE, BLACK, WHITE, WHITE]);

const CHECKER_SIDE = 6;
const CHECKER = pixels(
  CHECKER_SIDE,
  Array.from({ length: CHECKER_SIDE * CHECKER_SIDE }, (_, index) => {
    const column = index % CHECKER_SIDE;
    const row = Math.floor(index / CHECKER_SIDE);
    return (Math.floor(column / 2) + Math.floor(row / 2)) % 2 === 0 ? WHITE : BLACK;
  }),
);

describe("wandSelection", () => {
  it("picks pixels whose largest channel difference is within tolerance × 2.55", () => {
    const narrow = wandSelection(STRIPES, [{ x: 0, y: 0 }], { tolerance: 5, contiguous: true });
    const wide = wandSelection(STRIPES, [{ x: 0, y: 0 }], { tolerance: 6, contiguous: true });

    expect(Array.from(narrow)).toEqual([1, 0, 0, 0, 0]);
    expect(Array.from(wide)).toEqual([1, 1, 0, 0, 0]);
  });

  it("stops at a far colour when contiguous and jumps it when global", () => {
    const contiguous = wandSelection(STRIPES, [{ x: 0, y: 0 }], { tolerance: 24, contiguous: true });
    const global = wandSelection(STRIPES, [{ x: 0, y: 0 }], { tolerance: 24, contiguous: false });

    expect(Array.from(contiguous)).toEqual([1, 1, 0, 0, 0]);
    expect(Array.from(global)).toEqual([1, 1, 0, 1, 1]);
  });

  it("adds the area of every seed", () => {
    const picked = wandSelection(STRIPES, [{ x: 0, y: 0 }, { x: 2, y: 0 }], { tolerance: 1, contiguous: true });

    expect(Array.from(picked)).toEqual([1, 0, 1, 0, 0]);
  });

  it("picks the same area with many seeds as with each seed on its own", () => {
    const seeds = [
      { x: 0, y: 0 },
      { x: 2, y: 0 },
      { x: 5, y: 5 },
      { x: 3, y: 2 },
    ];

    for (const contiguous of [true, false]) {
      const together = wandSelection(CHECKER, seeds, { tolerance: 24, contiguous });
      expect(Array.from(together)).toEqual(oneByOneSeparately(CHECKER, seeds, contiguous));
    }
  });
});

describe("CutoutEngine", () => {
  const keepAll = solid(5, 1, WHITE);

  it("removes the selected area on the mask at the original size", () => {
    const engine = new CutoutEngine(STRIPES, keepAll);

    engine.select({ x: 4, y: 0 }, { tolerance: 24, contiguous: true }, false);
    engine.applySelection("remove");

    expect(Array.from(engine.maskSnapshot())).toEqual([KEPT, KEPT, KEPT, REMOVED, REMOVED]);
    expect(engine.hasEdits).toBe(true);
  });

  it("does not count a shift-click inside the selection as another area", () => {
    const engine = new CutoutEngine(STRIPES, keepAll);
    const wand = { tolerance: 24, contiguous: true };

    engine.select({ x: 0, y: 0 }, wand, false);
    engine.select({ x: 1, y: 0 }, wand, true);
    engine.select({ x: 3, y: 0 }, wand, true);

    expect(engine.selectedAreas).toBe(2);
  });

  it("keeps 30 undo steps and stays edited once older steps are dropped", () => {
    const engine = new CutoutEngine(STRIPES, keepAll);
    const edits = UNDO_STEPS + 1;

    for (let edit = 0; edit < edits; edit++) {
      engine.beginStroke({ x: edit % 5, y: 0 }, 1, edit % 2 === 0 ? "erase" : "keep");
      engine.endStroke();
    }
    let undone = 0;
    while (engine.undo()) undone++;

    expect(undone).toBe(UNDO_STEPS);
    expect(engine.canUndo).toBe(false);
    expect(engine.hasEdits).toBe(true);
  });

  it("drops the oldest steps once the undo history passes its byte limit", () => {
    const side = 64;
    const fullMaskPatchBytes = side * side;
    const stepsThatFit = 5;
    const undoHistoryMaxBytes = stepsThatFit * fullMaskPatchBytes;
    const engine = new CutoutEngine(solid(side, side, WHITE), solid(side, side, WHITE), undoHistoryMaxBytes);
    const center = { x: side / 2, y: side / 2 };
    const brushCoveringEverything = side * 2;

    for (let edit = 0; edit < stepsThatFit + 3; edit++) {
      engine.beginStroke(center, brushCoveringEverything, edit % 2 === 0 ? "erase" : "keep");
      engine.endStroke();
    }
    let undone = 0;
    while (engine.undo()) undone++;

    expect(stepsThatFit).toBeLessThan(UNDO_STEPS);
    expect(undone).toBe(stepsThatFit);
    expect(engine.hasEdits).toBe(true);
  });

  it("is clean again after undoing every step, and after a discard", () => {
    const engine = new CutoutEngine(STRIPES, keepAll);

    engine.beginStroke({ x: 2, y: 0 }, 1, "erase");
    engine.endStroke();
    engine.undo();

    expect(engine.hasEdits).toBe(false);
    expect(Array.from(engine.maskSnapshot())).toEqual([KEPT, KEPT, KEPT, KEPT, KEPT]);

    engine.redo();
    engine.discard();

    expect(engine.hasEdits).toBe(false);
    expect(engine.canRedo).toBe(false);
    expect(Array.from(engine.maskSnapshot())).toEqual([KEPT, KEPT, KEPT, KEPT, KEPT]);
  });

  it("keeps the edits one undo away after a discard", () => {
    const engine = new CutoutEngine(STRIPES, keepAll);
    engine.beginStroke({ x: 2, y: 0 }, 1, "erase");
    engine.endStroke();

    engine.discard();
    engine.undo();

    expect(engine.hasEdits).toBe(true);
    expect(Array.from(engine.maskSnapshot())).toEqual([KEPT, KEPT, REMOVED, KEPT, KEPT]);
  });

  it("adopts a newer saved mask as clean and keeps the edits one undo away", () => {
    const engine = new CutoutEngine(STRIPES, keepAll);
    engine.beginStroke({ x: 2, y: 0 }, 1, "erase");
    engine.endStroke();

    engine.adoptMask(pixels(5, [BLACK, WHITE, WHITE, WHITE, WHITE]));

    expect(engine.hasEdits).toBe(false);
    expect(Array.from(engine.maskSnapshot())).toEqual([REMOVED, KEPT, KEPT, KEPT, KEPT]);
    engine.undo();
    expect(engine.hasEdits).toBe(true);
    expect(Array.from(engine.maskSnapshot())).toEqual([KEPT, KEPT, REMOVED, KEPT, KEPT]);
    engine.redo();
    expect(engine.hasEdits).toBe(false);
  });

  it("counts a new edit after undoing past the saved mask as an edit for good", () => {
    const engine = new CutoutEngine(STRIPES, keepAll);
    engine.beginStroke({ x: 2, y: 0 }, 1, "erase");
    engine.endStroke();
    engine.adoptMask(keepAll);
    engine.undo();

    engine.beginStroke({ x: 0, y: 0 }, 1, "erase");
    engine.endStroke();
    engine.undo();

    expect(engine.hasEdits).toBe(true);
  });

  it("is clean after a save of the current mask", () => {
    const engine = new CutoutEngine(STRIPES, keepAll);
    engine.beginStroke({ x: 2, y: 0 }, 1, "erase");
    engine.endStroke();

    engine.markSaved(engine.maskSnapshot());

    expect(engine.hasEdits).toBe(false);
    expect(engine.canUndo).toBe(false);
  });

  it("stays edited when the mask changed after it was sent, and discards back to the sent mask", () => {
    const engine = new CutoutEngine(STRIPES, keepAll);
    engine.beginStroke({ x: 2, y: 0 }, 1, "erase");
    engine.endStroke();
    const sentMask = engine.maskSnapshot();
    engine.beginStroke({ x: 4, y: 0 }, 1, "erase");
    engine.endStroke();

    engine.markSaved(sentMask);

    expect(engine.hasEdits).toBe(true);
    engine.discard();
    expect(Array.from(engine.maskSnapshot())).toEqual([KEPT, KEPT, REMOVED, KEPT, KEPT]);
    expect(engine.hasEdits).toBe(false);
  });
});
