import { describe, expect, it } from "vitest";

import { viewDataInText, type ToolContent } from "./host";
import type { ReceiptViewData } from "./views/types";

const RECEIPT: ReceiptViewData = {
  view: "receipt",
  tool_prefix: "cenini___",
  action: "saved",
  summary: "Saved the style",
  slug: "ink-wash",
  not_added: [],
};

function textBlocks(...texts: string[]): ToolContent {
  return texts.map((text) => ({ type: "text" as const, text }));
}

describe("viewDataInText", () => {
  it("reads the view the CLI saved as the result text", () => {
    expect(viewDataInText(textBlocks(JSON.stringify(RECEIPT)))).toEqual(RECEIPT);
  });

  it("skips blocks that are prose, plain JSON or not views", () => {
    const content = textBlocks("Saved the style.", JSON.stringify({ view: "receipt" }), JSON.stringify(RECEIPT));
    expect(viewDataInText(content)).toEqual(RECEIPT);
  });

  it("ignores non-text blocks", () => {
    const content: ToolContent = [{ type: "image", data: "", mimeType: "image/png" }];
    expect(viewDataInText(content)).toBeNull();
  });

  it("does not strip a fenced view", () => {
    expect(viewDataInText(textBlocks(`\`\`\`json\n${JSON.stringify(RECEIPT)}\n\`\`\``))).toBeNull();
  });
});
