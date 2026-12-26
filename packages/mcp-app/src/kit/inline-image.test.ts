import { describe, expect, it } from "vitest";

import { dataUrlBlob } from "./inline-image";

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47];

describe("dataUrlBlob", () => {
  it("decodes the bytes and the media type of a base64 data URL", async () => {
    const blob = dataUrlBlob(`data:image/webp;base64,${btoa(String.fromCharCode(...PNG_SIGNATURE))}`);

    expect(blob?.type).toBe("image/webp");
    expect([...new Uint8Array(await blob!.arrayBuffer())]).toEqual(PNG_SIGNATURE);
  });

  it("refuses a link and a data URL that is not base64", () => {
    expect(dataUrlBlob("https://cdn.cenini.test/a.webp")).toBeNull();
    expect(dataUrlBlob("data:image/svg+xml,<svg/>")).toBeNull();
    expect(dataUrlBlob("data:image/webp;base64,not base64!")).toBeNull();
  });
});
