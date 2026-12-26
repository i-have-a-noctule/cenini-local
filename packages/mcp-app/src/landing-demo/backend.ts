import type {
  AnyViewData,
  BoxAsset,
  BoxSummary,
  BoxViewData,
  CardCapabilities,
  CutoutSession,
  CutoutViewData,
  GenerationEntry,
  StyleDetailData,
  StyleViewData,
  ReceiptViewData,
} from "../views/types";
import type { PlannedImage } from "../views/planned-images";

/*
 * The scripted Cenini server behind the landing's example chat. Each card id builds the first view
 * and answers the calls the real views make (generation_feed, box, style, style_card, cutout_room)
 * in the shapes of packages/core/src/cenini_core/tools/app_views.py. Nothing leaves the page.
 */

const TOOL_PREFIX = "cenini___";
const SESSION = "workshop";
const PROVIDER = "google";
const MODEL = "gemini-nano-banana-3";
const IMAGES = "/landing/chat";
const CAPABILITIES: CardCapabilities = { boxes: true, styles: true, save: true };
const LIMITS = { max_boxes: 10, max_assets: 50, max_box_bytes: 100 * 1024 * 1024 };
const MAX_REFERENCES = 6;
/** gen_<generation_id>#<index>, the image reference the card sends to box add. */
const GENERATION_REF = /^gen_(.+)#\d+$/;

const DESCRIPTION =
  "Renaissance oil painting on panel, brass and ivory automatons among people in a candlelit Florentine bottega, umber shadows, warm gold highlights, fine craquelure";

type Painting = { file: string; scene: string; width: number; height: number; bytes: number };

const PAINTINGS = {
  works: { file: "studio-works", scene: "An automaton guides a painter's hand at the easel", width: 600, height: 807, bytes: 102210 },
  styles: { file: "studio-styles", scene: "An automaton grinds pigments beside an open book of swatches", width: 600, height: 807, bytes: 146560 },
  boxes: { file: "studio-boxes", scene: "An automaton files small paintings into a wall of drawers", width: 600, height: 807, bytes: 136072 },
  memory: { file: "studio-memory", scene: "An automaton writes notes in a ledger by candlelight", width: 600, height: 807, bytes: 121288 },
  storage: { file: "studio-storage", scene: "An automaton on a library ladder shelves framed paintings", width: 600, height: 807, bytes: 123072 },
  coins: { file: "credits-counting", scene: "An automaton weighs gold coins on a balance", width: 600, height: 801, bytes: 60780 },
  welcome: { file: "steps-welcome", scene: "An automaton shows a visitor around the studio", width: 600, height: 807, bytes: 57434 },
  client: { file: "studio-try", scene: "An automaton hands a finished sketch to a client", width: 600, height: 807, bytes: 98222 },
} satisfies Record<string, Painting>;

type PaintingKey = keyof typeof PAINTINGS;

const STYLE = { slug: "bottega-brass", name: "Bottega Brass" };
const BOX = { slug: "workshop-scenes", name: "Workshop scenes" };
const PRODUCTS = { slug: "products", name: "Products" };

const urlOf = (key: PaintingKey) => `${IMAGES}/${PAINTINGS[key].file}.webp`;

/** One job of a batch. Seconds count from the moment the card opens; a negative start is an earlier job. */
type JobSpec = { painting: PaintingKey; sequence: number; startsAtSecond: number; seconds: number; style?: boolean; saved?: boolean };

type GenerationCard = { own: JobSpec[]; earlier?: JobSpec[] };

const EARLIER_START = -600;

const GENERATION_CARDS = {
  "gen-four": {
    own: [
      { painting: "works", sequence: 0, startsAtSecond: -0.3, seconds: 6.4 },
      { painting: "styles", sequence: 1, startsAtSecond: -0.3, seconds: 7.7 },
      { painting: "boxes", sequence: 2, startsAtSecond: -0.3, seconds: 8.5 },
      { painting: "memory", sequence: 3, startsAtSecond: -0.3, seconds: 9.6 },
    ],
  },
  "gen-four-done": {
    own: [
      { painting: "works", sequence: 0, startsAtSecond: -0.3, seconds: 2.2 },
      { painting: "styles", sequence: 1, startsAtSecond: -0.3, seconds: 2.6 },
      { painting: "boxes", sequence: 2, startsAtSecond: -0.3, seconds: 2.9 },
      { painting: "memory", sequence: 3, startsAtSecond: -0.3, seconds: 3.2 },
    ],
  },
  "gen-style": {
    own: [
      { painting: "coins", sequence: 4, startsAtSecond: -0.3, seconds: 7.1, style: true },
      { painting: "storage", sequence: 5, startsAtSecond: -0.3, seconds: 8.6, style: true },
    ],
    earlier: [
      { painting: "works", sequence: 0, startsAtSecond: EARLIER_START, seconds: 6.4, saved: true },
      { painting: "styles", sequence: 1, startsAtSecond: EARLIER_START, seconds: 7.7, saved: true },
      { painting: "boxes", sequence: 2, startsAtSecond: EARLIER_START, seconds: 8.5, saved: true },
      { painting: "memory", sequence: 3, startsAtSecond: EARLIER_START, seconds: 9.6, saved: true },
    ],
  },
  "gen-reuse": {
    own: [{ painting: "welcome", sequence: 0, startsAtSecond: -0.3, seconds: 7.8, style: true }],
  },
  "gen-memory": {
    own: [{ painting: "client", sequence: 6, startsAtSecond: -0.3, seconds: 8.2, style: true }],
    earlier: [
      { painting: "coins", sequence: 4, startsAtSecond: EARLIER_START, seconds: 7.1, style: true },
      { painting: "storage", sequence: 5, startsAtSecond: EARLIER_START, seconds: 8.6, style: true },
    ],
  },
} satisfies Record<string, GenerationCard>;

export type CardId = keyof typeof GENERATION_CARDS | "box-workshop" | "style-bottega" | "cutout-hare";

export const CARD_IDS: readonly CardId[] = [...(Object.keys(GENERATION_CARDS) as (keyof typeof GENERATION_CARDS)[]), "box-workshop", "style-bottega", "cutout-hare"];

export type DemoBackend = {
  initial: AnyViewData;
  /** The images the generate_image arguments ask for, which the card draws before its result arrives. */
  planned: PlannedImage[] | null;
  call(tool: string, args: Record<string, unknown>): AnyViewData;
};

/** runKey makes each replay a new batch, so the card's local feed copy never paints an earlier run. */
export function demoBackend(cardId: CardId, runKey: string, openedAtMs: number): DemoBackend {
  if (cardId === "box-workshop") return libraryBackend(boxView());
  if (cardId === "style-bottega") return libraryBackend(styleView());
  if (cardId === "cutout-hare") return cutoutBackend(openedAtMs);
  return generationBackend(cardId, GENERATION_CARDS[cardId], runKey, openedAtMs);
}

/* Generations */

function shortHash(text: string): string {
  let value = 2166136261;
  for (const char of text) value = Math.imul(value ^ char.charCodeAt(0), 16777619) >>> 0;
  return value.toString(36).padStart(7, "0").slice(-7);
}

function generationBackend(cardId: string, card: GenerationCard, runKey: string, openedAtMs: number): DemoBackend {
  const jobIdOf = (job: JobSpec) => `job_${shortHash(`${runKey}${job.painting}${job.sequence}`)}`;
  const generationIdOf = (job: JobSpec) => `gen_${shortHash(`${cardId}${job.painting}${job.sequence}`)}`;
  const savedGenerations = new Set<string>();
  const boxes: BoxSummary[] = cardId === "gen-four" || cardId === "gen-four-done" ? [] : [summaryOf(BOX, workshopAssets())];

  function entryOf(job: JobSpec, nowMs: number): GenerationEntry {
    const createdAtMs = openedAtMs + job.startsAtSecond * 1000;
    const elapsedSeconds = Math.max(0, (nowMs - createdAtMs) / 1000);
    const isDone = elapsedSeconds >= job.seconds;
    const painting = PAINTINGS[job.painting];
    const generationId = generationIdOf(job);
    return {
      job_id: jobIdOf(job),
      state: isDone ? "completed" : "running",
      created_at_ms: createdAtMs,
      elapsed_seconds: isDone ? job.seconds : elapsedSeconds,
      scene: painting.scene,
      description: DESCRIPTION,
      style: job.style ? STYLE : null,
      provider: PROVIDER,
      model: MODEL,
      params: { aspect_ratio: "3:4", resolution: "1K", output_format: "webp" },
      generation_id: isDone ? generationId : null,
      duration_seconds: isDone ? job.seconds : null,
      downgrades: [],
      error: null,
      sequence: job.sequence,
      images: isDone
        ? [
            {
              index: 0,
              width: painting.width,
              height: painting.height,
              media_type: "image/webp",
              thumb_url: urlOf(job.painting),
              url: urlOf(job.painting),
              path: null,
              saved: Boolean(job.saved) || savedGenerations.has(generationId),
            },
          ]
        : [],
    };
  }

  return {
    initial: {
      view: "generations",
      tool_prefix: TOOL_PREFIX,
      session: SESSION,
      batch_id: `batch_${shortHash(runKey)}`,
      job_ids: card.own.map(jobIdOf),
      first_sequence: card.own[0]?.sequence ?? 0,
      capabilities: CAPABILITIES,
    },
    planned: card.own.map((job) => ({ scene: PAINTINGS[job.painting].scene, aspectRatio: "3:4" })),
    call(tool, args) {
      if (tool === "generation_feed") {
        const nowMs = Date.now();
        const entries = [...card.own, ...(card.earlier ?? [])].map((job) => entryOf(job, nowMs));
        return { view: "generations", tool_prefix: TOOL_PREFIX, session: SESSION, now_ms: nowMs, capabilities: CAPABILITIES, entries };
      }
      if (tool === "style_card" && args.action === "create_from_generation") {
        const name = String(args.name);
        return receipt("style created", `Style '${name}' created.`, slugOf(name));
      }
      if (tool === "box" && args.action === "list") return { view: "boxes", tool_prefix: TOOL_PREFIX, limits: LIMITS, boxes };
      if (tool === "box" && args.action === "create") {
        const name = String(args.name);
        boxes.push(summaryOf({ slug: slugOf(name), name }, []));
        return receipt("box created", `Box '${name}' created.`, slugOf(name));
      }
      if (tool === "box" && args.action === "add") {
        for (const image of Array.isArray(args.images) ? args.images : []) {
          const generationId = GENERATION_REF.exec(String(image))?.[1];
          if (generationId) savedGenerations.add(generationId);
        }
        const box = boxes.find((candidate) => candidate.slug === args.box);
        if (box) {
          const addedCount = Array.isArray(args.images) ? args.images.length : 0;
          box.image_count += addedCount;
          box.ready_count += addedCount;
        }
        return receipt("added to box", `Added to '${String(args.box)}'.`, String(args.box));
      }
      throw new Error(`The example has no answer for ${tool}.`);
    },
  };
}

function receipt(action: string, summary: string, slug: string): ReceiptViewData {
  return { view: "receipt", tool_prefix: TOOL_PREFIX, action, summary, slug, not_added: [] };
}

function slugOf(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

/* Boxes and styles */

const WORKSHOP: readonly PaintingKey[] = ["works", "styles", "boxes", "memory"];

function workshopAssets(): BoxAsset[] {
  return WORKSHOP.map((key, position) => ({
    asset_id: `ast_${shortHash(key)}`,
    ref: `box:${BOX.slug}/ast_${shortHash(key)}`,
    status: "ready",
    source: "generation",
    width: PAINTINGS[key].width,
    height: PAINTINGS[key].height,
    bytes: PAINTINGS[key].bytes,
    media_type: "image/webp",
    thumb_url: urlOf(key),
    created_at: new Date(Date.now() - (60 - position) * 1000).toISOString(),
  }));
}

function summaryOf(box: { slug: string; name: string }, assets: readonly BoxAsset[]): BoxSummary {
  return {
    slug: box.slug,
    name: box.name,
    description: null,
    image_count: assets.length,
    ready_count: assets.length,
    pending_count: 0,
    total_bytes: assets.reduce((total, asset) => total + asset.bytes, 0),
    covers: assets.slice(0, 4).map((asset) => ({ thumb_url: asset.thumb_url })),
    console_url: null,
  };
}

function boxView(): BoxViewData {
  const assets = workshopAssets();
  return { view: "box", tool_prefix: TOOL_PREFIX, limits: LIMITS, box: summaryOf(BOX, assets), assets };
}

function styleDetail(): StyleDetailData {
  return {
    ...STYLE,
    provider: PROVIDER,
    model: MODEL,
    aspect_ratio: "3:4",
    resolution: "1K",
    output_format: "webp",
    reference_count: 1,
    reference_thumbs: [urlOf("styles")],
    console_url: null,
    description: DESCRIPTION,
    example_subject: PAINTINGS.styles.scene,
    quality: null,
    transparency: null,
    box: BOX.slug,
    references: [{ reference_id: `ref_${shortHash("styles")}`, thumb_url: urlOf("styles") }],
    made_with: [],
  };
}

function styleView(): StyleViewData {
  return { view: "style", tool_prefix: TOOL_PREFIX, max_references: MAX_REFERENCES, style: styleDetail() };
}

function libraryBackend(initial: BoxViewData | StyleViewData): DemoBackend {
  return {
    initial,
    planned: null,
    call(tool, args) {
      if (tool === "box" && args.action === "list") {
        return { view: "boxes", tool_prefix: TOOL_PREFIX, limits: LIMITS, boxes: [summaryOf(BOX, workshopAssets()), summaryOf(PRODUCTS, [])] };
      }
      if (tool === "box" && args.action === "get") return boxView();
      if (tool === "style_card" && args.action === "list") {
        const { description: _description, example_subject: _subject, quality: _quality, transparency: _transparency, box: _box, references: _references, made_with: _madeWith, ...summary } =
          styleDetail();
        return { view: "styles", tool_prefix: TOOL_PREFIX, max_references: MAX_REFERENCES, styles: [summary] };
      }
      if (tool === "style_card") return styleView();
      throw new Error(`The example has no answer for ${tool}.`);
    },
  };
}

/* Cutout */

const CUTOUT_GENERATION = "gen_hare0417";
const AGENT_FIX_SECONDS = 5.5;
const SESSION_MINUTES = 30;

function cutoutBackend(openedAtMs: number): DemoBackend {
  let revision = 1;
  let state: CutoutSession["state"] = "open";
  const ratings = new Map<number, "good" | "bad">();
  const fixedAtMs = openedAtMs + AGENT_FIX_SECONDS * 1000;
  const startedAt = new Date(openedAtMs - 2000).toISOString();

  function session(nowMs: number): CutoutSession {
    const isFixed = nowMs >= fixedAtMs;
    const version = isFixed ? 2 : 1;
    const isAgentWorking = !isFixed && state === "open";
    const rated = (number: number) => (ratings.has(number) ? { rating: ratings.get(number) } : {});
    return {
      session_id: "cut_7hq2r",
      generation_id: CUTOUT_GENERATION,
      index: 0,
      state,
      expires_at: new Date(openedAtMs + SESSION_MINUTES * 60 * 1000).toISOString(),
      minutes_left: SESSION_MINUTES,
      revision: revision + (isFixed ? 1 : 0),
      version,
      method: "birefnet",
      settings: { method: "birefnet", edges: "balanced", decontaminate_px: 2, flat_tolerance: 12, islands_min_px: 64, fill_holes: true, feather_px: 1 },
      recuts_left: 4,
      max_recuts: 5,
      reopens_left: 2,
      max_reopens: 2,
      image_width: 450,
      image_height: 600,
      agent_active: isAgentWorking,
      ...(isAgentWorking ? { agent_work: { action: "adjust" as const, started_at: startedAt } } : {}),
      versions: [
        { version: 1, author: "agent", method: "birefnet", created_at: startedAt, restored_from: null, thumb_url: `${IMAGES}/hare-v1.png`, ...rated(1) },
        ...(isFixed
          ? [{ version: 2, author: "agent" as const, method: "birefnet", created_at: new Date(fixedAtMs).toISOString(), restored_from: null, thumb_url: `${IMAGES}/hare-v2.png`, ...rated(2) }]
          : []),
      ],
    };
  }

  function view(withPixels: boolean): CutoutViewData {
    const nowMs = Date.now();
    const current = session(nowMs);
    const pixels = withPixels ? { source: `${IMAGES}/hare.jpg`, mask: `${IMAGES}/hare-mask-v${current.version}.png` } : {};
    return { view: "cutout", tool_prefix: TOOL_PREFIX, now_ms: nowMs, session: current, ...pixels };
  }

  return {
    initial: view(false),
    planned: null,
    call(tool, args) {
      if (tool !== "cutout_room") throw new Error(`The example has no answer for ${tool}.`);
      if (args.action === "rate") {
        const version = Number(args.version);
        if (args.rating === "good" || args.rating === "bad") ratings.set(version, args.rating);
        else ratings.delete(version);
        revision += 1;
      }
      if (args.action === "finish") {
        state = "done";
        revision += 1;
      }
      return view(args.action === "open");
    },
  };
}
