import { describe, expect, it } from "vitest";

import type { CardCapabilities, GenerationEntry } from "./types";
import { handoffText } from "./use-batch-handoff";

function finished(jobId: string, generationId: string | null, error: string | null): GenerationEntry {
  return {
    job_id: jobId,
    state: generationId === null ? "failed" : "completed",
    created_at_ms: 0,
    elapsed_seconds: 1,
    scene: "a kite",
    description: "",
    style: null,
    provider: null,
    model: null,
    params: {},
    generation_id: generationId,
    duration_seconds: null,
    downgrades: [],
    error,
    images: generationId === null ? [] : [keptImage(`gen_${generationId}#0`)],
    sequence: null,
  };
}

function keptImage(ref: string | undefined): GenerationEntry["images"][number] {
  return { index: 0, width: 1024, height: 1024, media_type: "image/png", thumb_url: null, url: null, path: null, saved: false, ref };
}

const HOSTED: CardCapabilities = { boxes: true, styles: true, save: true };
const LOCAL: CardCapabilities = { boxes: false, styles: false, save: false };

describe("handoffText", () => {
  it("names the ref of each image and each failure by the letter the card shows", () => {
    const text = handoffText(
      "b7c1d2e3f4a5",
      ["a", "b", "c"],
      0,
      [finished("a", "01JFAB12", null), finished("b", null, "The model refused the prompt.")],
      "cenini___",
      HOSTED,
    );

    expect(text).toBe(
      [
        "Cenini batch b7c1d2e3f4a5 finished.",
        "image A: gen_01JFAB12#0",
        "image B: failed: The model refused the prompt.",
        "image C: failed: it did not start",
        "Pass a ref in any image argument. cenini___save_image takes the generation_id inside a ref: gen_<generation_id>#<index>.",
      ].join("\n"),
    );
  });

  it("names the images of a later batch by their session letters", () => {
    const text = handoffText("b7c1d2e3f4a5", ["a", "b"], 8, [finished("a", "01JF1", null), finished("b", "01JF2", null)], "cenini___", HOSTED);

    expect(text).toContain("image I: gen_01JF1#0\nimage J: gen_01JF2#0");
  });

  it("builds the ref of an image from a server that sends none", () => {
    const entry = { ...finished("a", "01JFAB12", null), images: [keptImage(undefined)] };

    const text = handoffText("b7c1d2e3f4a5", ["a"], 0, [entry], "cenini___", HOSTED);

    expect(text).toContain("image A: gen_01JFAB12#0");
  });

  it("names the saved files instead of save_image on a local server", () => {
    const savedEntry = finished("a", "gen_ab12", null);
    const withFile = { ...savedEntry, images: [{ index: 0, width: 1024, height: 1024, media_type: "image/png", thumb_url: null, url: null, path: "/home/me/cenini-images/kite-ab12-0.png", saved: true }] };

    const text = handoffText("b7c1d2e3f4a5", ["a"], 0, [withFile], "cenini___", LOCAL);

    expect(text).toContain("Saved to /home/me/cenini-images/kite-ab12-0.png");
    expect(text).not.toContain("save_image");
  });
});
