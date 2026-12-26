import { describe, expect, it } from "vitest";

import { generationRef } from "../views/image-names";
import { demoBackend } from "./backend";

describe("landing demo backend", () => {
  it("marks an image saved once the card adds its reference to a box", () => {
    const backend = demoBackend("gen-four", "run-1", 0);
    const before = backend.call("generation_feed", {});
    const entry = (before as { entries: { generation_id: string }[] }).entries[0];

    backend.call("box", { action: "add", box: "workshop-scenes", images: [generationRef(entry.generation_id, 0)] });
    const after = backend.call("generation_feed", {}) as {
      entries: { generation_id: string; images: { saved: boolean }[] }[];
    };

    expect(after.entries.find((saved) => saved.generation_id === entry.generation_id)?.images[0].saved).toBe(true);
  });
});
