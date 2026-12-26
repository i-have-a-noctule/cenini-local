import { describe, expect, it } from "vitest";

import { newReferenceId } from "./style-made-with";
import type { StyleReference } from "./types";

function reference(referenceId: string): StyleReference {
  return { reference_id: referenceId, thumb_url: null };
}

describe("newReferenceId", () => {
  it("finds the reference that the add created", () => {
    expect(newReferenceId([reference("r1")], [reference("r1"), reference("r2")])).toBe("r2");
  });

  it("picks the add's reference over one the agent added since the card was drawn", () => {
    expect(newReferenceId([reference("r1")], [reference("r1"), reference("agent"), reference("ours")])).toBe("ours");
  });

  it("finds none when the server returned a reference the style already held", () => {
    expect(newReferenceId([reference("r1")], [reference("r1")])).toBeNull();
  });
});
