import "../fonts.css";
import "../theme.css";
import "../kit/canvas.css";

import { StrictMode, useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";

import { HostContext, type CeniniHost } from "../host";
import { CutoutView } from "../views/cutout/cutout-view";
import { GenerationsSkeleton, GenerationsView } from "../views/generations";
import { BoxView, StyleView } from "../views/library";
import type { AnyViewData } from "../views/types";
import { CARD_IDS, demoBackend, type CardId } from "./backend";
import { keepScrollWithVisitor, runCommand, type DemoEvent } from "./bridge";

/*
 * The landing's example chat embeds this page once per Cenini card, the way a chat embeds app.html.
 * It renders the real views against the scripted backend and lets the landing press their controls.
 */

const params = new URLSearchParams(location.search);
const requestedCard = params.get("card");
const cardKey = params.get("key") ?? "card";
const TOOL_PREFIX = "cenini___";
const SERVER_DELAY_MS = 240;
/** How long the generate_image call takes to return its batch: the card shows its skeleton meanwhile. */
const RESULT_DELAY_MS = 1100;

function post(event: DemoEvent) {
  window.parent.postMessage({ ...event, cardKey }, window.location.origin);
}

function isCardId(candidate: string | null): candidate is CardId {
  return CARD_IDS.some((cardId) => cardId === candidate);
}

function DemoCard({ cardId }: { cardId: CardId }) {
  const [teardown] = useState(() => new AbortController());
  const backend = useMemo(() => demoBackend(cardId, `${cardKey}-${Date.now()}`, Date.now() + (cardId.startsWith("gen-") ? RESULT_DELAY_MS : 0)), [cardId]);
  const [hasResult, setHasResult] = useState(backend.planned === null);
  const host = useMemo<CeniniHost>(
    () => ({
      async callCenini(tool, args, expected) {
        await new Promise((resolve) => setTimeout(resolve, SERVER_DELAY_MS));
        const view = backend.call(tool.replace(TOOL_PREFIX, ""), args);
        if (view.view !== expected) throw new Error(`Expected ${expected}, got ${view.view}.`);
        return view as never;
      },
      async openLink(url) {
        post({ kind: "link", url });
      },
      async tellAgent(text) {
        post({ kind: "agent", mode: "tell", text });
      },
      async askAgent(text) {
        post({ kind: "agent", mode: "ask", text });
      },
      isFullscreen: false,
      canFullscreen: false,
      async toggleFullscreen() {},
      toolPrefix: TOOL_PREFIX,
      teardownSignal: teardown.signal,
    }),
    [backend, teardown],
  );

  useEffect(() => {
    if (hasResult) return;
    const timer = setTimeout(() => setHasResult(true), RESULT_DELAY_MS);
    return () => clearTimeout(timer);
  }, [hasResult]);

  if (!hasResult && backend.planned) return <GenerationsSkeleton planned={backend.planned} />;
  return (
    <HostContext.Provider value={host}>
      <ViewFor viewData={backend.initial} planned={backend.planned ?? []} />
    </HostContext.Provider>
  );
}

function ViewFor({ viewData, planned }: { viewData: AnyViewData; planned: NonNullable<ReturnType<typeof demoBackend>["planned"]> }) {
  switch (viewData.view) {
    case "generations":
      return <GenerationsView initial={viewData} planned={planned} />;
    case "box":
      return <BoxView initial={viewData} />;
    case "style":
      return <StyleView initial={viewData} />;
    case "cutout":
      return <CutoutView initial={viewData} isReplayed={false} />;
    default:
      return null;
  }
}

keepScrollWithVisitor();

window.addEventListener("message", (event) => {
  if (event.source !== window.parent || event.origin !== window.location.origin) return;
  void runCommand(event.data, post);
});

const rootElement = document.getElementById("root");
if (rootElement) {
  new ResizeObserver(() => post({ kind: "height", height: Math.ceil(rootElement.getBoundingClientRect().height) })).observe(rootElement);
  createRoot(rootElement).render(
    <StrictMode>
      <div className="cx" data-theme="dark" data-display-mode="inline">
        {isCardId(requestedCard) ? <DemoCard cardId={requestedCard} /> : <p className="cx-state fallback">This example has no card.</p>}
      </div>
    </StrictMode>,
  );
}
