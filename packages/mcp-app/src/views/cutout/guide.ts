import type { BrushMode } from "./engine";
import type { Mode } from "./rail";

type GuideKey = Mode | "eraserRestore";
type Guide = { title: string; text: string };

const GUIDE: Record<GuideKey, Guide> = {
  wand: {
    title: "Select by color",
    text: "Click the image to select an area of similar color. Shift-click to add more areas. Then press Erase or Restore.",
  },
  eraser: {
    title: "Eraser",
    text: "Paint over the parts you want to remove. Switch to Restore to paint back parts that were removed by mistake.",
  },
  eraserRestore: {
    title: "Eraser · Restore",
    text: "Paint over the parts that should be visible. The original image comes back where you paint.",
  },
  compare: {
    title: "Compare",
    text: "Drag across the image to move the line. Left of the line is the cutout, right is the original.",
  },
  versions: {
    title: "Versions",
    text: "Click a version to look at it. Restore makes it the current version. Your unsaved edits are never lost.",
  },
  advanced: {
    title: "Advanced",
    text: "Re-cut the whole image again with different settings. Use this when a problem repeats everywhere, not for one spot.",
  },
};

export function guideFor(mode: Mode, brushMode: BrushMode): Guide {
  const isRestoring = mode === "eraser" && brushMode === "keep";
  return GUIDE[isRestoring ? "eraserRestore" : mode];
}
