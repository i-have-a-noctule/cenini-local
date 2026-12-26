import { afterEach, describe, expect, it, vi } from "vitest";

import { runCommand, type DemoEvent } from "./bridge";

const CONTROL_WIDTH = 40;
const CONTROL_HEIGHT = 20;

/** A card scroller 100px wide with one control, which moves as the scroller scrolls. */
function cardWithControlAt(left: number) {
  const landingScrolls: string[] = [];
  const scroller = {
    scrollLeft: 0,
    scrollTop: 0,
    parentElement: null,
    getBoundingClientRect: () => ({ left: 0, right: 100, top: 0, bottom: 100 }),
  };
  const control = {
    parentElement: scroller,
    scrollIntoView: () => landingScrolls.push("scrollIntoView"),
    focus: () => landingScrolls.push("focus"),
    getBoundingClientRect: () => {
      const x = left - scroller.scrollLeft;
      return { x, y: 0, left: x, right: x + CONTROL_WIDTH, top: 0, bottom: CONTROL_HEIGHT, width: CONTROL_WIDTH, height: CONTROL_HEIGHT };
    },
  };
  vi.stubGlobal("document", { querySelectorAll: () => [control] });
  return { landingScrolls };
}

async function locate(): Promise<DemoEvent[]> {
  const events: DemoEvent[] = [];
  await runCommand({ kind: "locate", id: "1", selector: "button" }, (event) => events.push(event));
  return events;
}

describe("landing demo bridge", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("locates a control without a call that scrolls the landing", async () => {
    const { landingScrolls } = cardWithControlAt(10);

    await locate();

    expect(landingScrolls).toEqual([]);
  });

  it.each([
    { position: "in view", left: 10, shownAt: 10 },
    { position: "past the right edge", left: 250, shownAt: 60 },
    { position: "past the left edge", left: -30, shownAt: 0 },
  ])("shows a control $position inside its card", async ({ left, shownAt }) => {
    cardWithControlAt(left);

    const events = await locate();

    expect(events).toEqual([{ kind: "located", id: "1", rect: { x: shownAt, y: 0, width: CONTROL_WIDTH, height: CONTROL_HEIGHT } }]);
  });
});
