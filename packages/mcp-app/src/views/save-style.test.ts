import { describe, expect, it } from "vitest";

import { disabledReasonOf, suggestedName } from "./save-style";
import type { GenerationEntry } from "./types";

function completed(description: string): GenerationEntry {
  return {
    job_id: "job-1",
    state: "completed",
    created_at_ms: 0,
    elapsed_seconds: 1,
    scene: "a harbor at dawn",
    description,
    style: null,
    provider: null,
    model: null,
    params: {},
    generation_id: "gen-1",
    duration_seconds: null,
    downgrades: [],
    error: null,
    images: [],    sequence: null,

  };
}

describe("disabledReasonOf", () => {
  it("lets a finished image with a description become a style", () => {
    expect(disabledReasonOf({ entry: completed("Ink wash"), image: null, imageName: "A" })).toBeNull();
  });

  it("names the missing description of an image made without one", () => {
    expect(disabledReasonOf({ entry: completed("  "), image: null, imageName: "A" })).toBe("This image has no saved description.");
  });

  it("waits for an image that is still running", () => {
    const running = { ...completed("Ink wash"), state: "running" as const, generation_id: null };
    expect(disabledReasonOf({ entry: running, image: null, imageName: "A" })).toBe("The image is not ready yet.");
  });
});

describe("suggestedName", () => {
  it("takes the first two words of the description", () => {
    expect(suggestedName("Impressionist oil painting. Visible loose brushstrokes")).toBe("Impressionist oil");
  });

  it("drops a whole word instead of cutting it when the name grows past 24 characters", () => {
    expect(suggestedName("Hyperrealistic photojournalism, grain")).toBe("Hyperrealistic");
  });
});
