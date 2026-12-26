import { describe, expect, it } from "vitest";

import { descriptionSegments, uniqueColors } from "./colors";

describe("uniqueColors", () => {
  it("reads every spelling of white as one color", () => {
    const colors = uniqueColors("#fff, #FFFFFF and rgb(255,255,255)");
    expect(colors.map((code) => code.key)).toEqual(["#FFFFFF"]);
  });

  it("finds no color in a code that is not hex", () => {
    expect(uniqueColors("#zzz")).toEqual([]);
  });

  it("skips an rgb() channel over 255", () => {
    expect(uniqueColors("rgb(300, 0, 0)")).toEqual([]);
  });

  it("marks navy as dark and gold as light", () => {
    expect(uniqueColors("#1E2A3A #F4C430").map((code) => code.isDark)).toEqual([true, false]);
  });
});

describe("descriptionSegments", () => {
  it("splits the description into plain text and color codes", () => {
    const segments = descriptionSegments("flat #1E2A3A ink");
    expect(segments.map((segment) => [segment.text, segment.code?.key ?? null])).toEqual([
      ["flat ", null],
      ["#1E2A3A", "#1E2A3A"],
      [" ink", null],
    ]);
  });
});
