import { describe, expect, it } from "vitest";

import { plannedImagesOf } from "./planned-images";

describe("plannedImagesOf", () => {
  it("reads each item of images, falling back to the shared aspect ratio", () => {
    const planned = plannedImagesOf({
      aspect_ratio: "1:1",
      images: [{ scene: "a fox", aspect_ratio: "16:9" }, { scene: "a hen" }],
    });

    expect(planned).toEqual([
      { scene: "a fox", aspectRatio: "16:9" },
      { scene: "a hen", aspectRatio: "1:1" },
    ]);
  });

  it("reads one image from a single scene", () => {
    expect(plannedImagesOf({ scene: "a fox", aspect_ratio: "3:2" })).toEqual([{ scene: "a fox", aspectRatio: "3:2" }]);
  });

  it("returns nothing for any other shape", () => {
    expect(plannedImagesOf(null)).toEqual([]);
    expect(plannedImagesOf({ images: "a fox" })).toEqual([]);
    expect(plannedImagesOf({ scene: 3 })).toEqual([]);
  });
});
