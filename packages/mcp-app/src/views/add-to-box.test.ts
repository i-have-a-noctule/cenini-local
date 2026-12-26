import { describe, expect, it } from "vitest";

import type { CeniniHost } from "../host";
import { addSelection, type SelectedImage } from "./add-to-box";
import type { ReceiptViewData } from "./types";

function selected(cardName: string, generationId: string): SelectedImage {
  return { key: generationId, cardName, generationId, index: 0, thumbUrl: null };
}

function receipt(summary: string, notAdded: string[]): ReceiptViewData {
  return { view: "receipt", tool_prefix: "cenini___", action: "box_add", summary, slug: "dicca", not_added: notAdded };
}

const SELECTION = [selected("A", "GEN1"), selected("B", "GEN2"), selected("C", "GEN3")];

function hostAnswering(answer: ReceiptViewData) {
  const calls: unknown[] = [];
  const callCenini = (async (_tool: string, args: unknown) => {
    calls.push(args);
    return answer;
  }) as CeniniHost["callCenini"];
  return { calls, callCenini };
}

describe("addSelection", () => {
  it("sends images of different generations in one call", async () => {
    const host = hostAnswering(receipt("Added 3 image(s) to box 'dicca'.", []));

    const outcome = await addSelection(host, "dicca", SELECTION);

    expect(host.calls).toEqual([{ action: "add", box: "dicca", images: ["gen_GEN1#0", "gen_GEN2#0", "gen_GEN3#0"] }]);
    expect(outcome).toEqual({ added: SELECTION, errorText: null });
  });

  it("keeps an image that was left out selected and says why", async () => {
    const summary = "Added 2 image(s) to box 'dicca'. Not added, because outputs last 7 days: gen_GEN2#0.";
    const host = hostAnswering(receipt(summary, ["gen_GEN2#0"]));

    const outcome = await addSelection(host, "dicca", SELECTION);

    expect(outcome).toEqual({ added: [SELECTION[0], SELECTION[2]], errorText: summary });
  });
});
