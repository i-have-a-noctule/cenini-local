import { describe, expect, it } from "vitest";

import { MAX_SCALE, anchoredScroll, clampZoom, fitScale } from "./zoom";

describe("zoom", () => {
  it("fits the side that runs out of room first", () => {
    expect(fitScale({ width: 428, height: 228 }, { width: 400, height: 400 }, 28)).toBe(0.5);
  });

  it("never zooms out past the fit or in past the most pixels per image pixel", () => {
    const fit = 0.5;

    expect([clampZoom(0.2, fit), clampZoom(3, fit), clampZoom(100, fit)]).toEqual([1, 3, MAX_SCALE / fit]);
  });

  it("keeps the image point under the anchor fixed when the stage grows", () => {
    const anchor = { shareX: 0.25, shareY: 0.5, viewportX: 120, viewportY: 80 };

    const scroll = anchoredScroll({ left: 14, top: 14 }, { width: 800, height: 600 }, anchor);

    const pointAfterZoom = { x: 14 + 0.25 * 800 - scroll.left, y: 14 + 0.5 * 600 - scroll.top };
    expect(pointAfterZoom).toEqual({ x: 120, y: 80 });
  });
});
