export const VIEW_NAMES = [
  "generations",
  "boxes",
  "box",
  "styles",
  "style",
  "cutout",
  "receipt",
] as const;

export type ViewName = (typeof VIEW_NAMES)[number];

type ViewEnvelope<Name extends ViewName> = { view: Name; tool_prefix: string };

export type GenerationState = "running" | "completed" | "failed";

/** The card actions the server supports. A local server has no boxes, styles or save_image. */
export type CardCapabilities = { boxes: boolean; styles: boolean; save: boolean };

export type GenerationImage = {
  index: number;
  width: number | null;
  height: number | null;
  media_type: string;
  thumb_url: string | null;
  url: string | null;
  /** The absolute file path of the original on this computer; only a local server sets it. */
  path: string | null;
  saved: boolean;
  /** The string every Cenini image argument takes for this image; only the hosted server sets it. */
  ref?: string;
};

export type GenerationEntry = {
  job_id: string;
  state: GenerationState;
  created_at_ms: number;
  elapsed_seconds: number;
  scene: string;
  description: string;
  style: { slug: string; name: string } | null;
  provider: string | null;
  model: string | null;
  params: Record<string, string | number | boolean | null>;
  generation_id: string | null;
  duration_seconds: number | null;
  downgrades: string[];
  error: string | null;
  images: GenerationImage[];
  /** The job's number in its session; null for an entry stored before sessions numbered jobs. */
  sequence: number | null;
};

export type GenerationStartedViewData = ViewEnvelope<"generations"> & {
  session: string;
  batch_id: string;
  job_ids: string[];
  /** Job i of this call has the session number first_sequence + i. */
  first_sequence: number;
  capabilities: CardCapabilities;
  /** A short-lived signed link to the status file of the batch; only the hosted server sends it. */
  status_url?: string;
};

export type GenerationFeedViewData = ViewEnvelope<"generations"> & {
  session: string;
  now_ms: number;
  capabilities: CardCapabilities;
  entries: GenerationEntry[];
};

export type GenerationsViewData = GenerationStartedViewData | GenerationFeedViewData;

export type BoxLimits = { max_boxes: number; max_assets: number; max_box_bytes: number };

export type BoxCover = { thumb_url: string | null };

export type BoxSummary = {
  slug: string;
  name: string;
  description: string | null;
  image_count: number;
  ready_count: number;
  pending_count: number;
  total_bytes: number;
  covers: BoxCover[];
  console_url: string | null;
};

export type BoxAssetStatus = "pending" | "ready" | "failed";

export type BoxAsset = {
  asset_id: string;
  ref: string;
  status: BoxAssetStatus;
  source: "upload" | "generation" | "agent";
  width: number;
  height: number;
  bytes: number;
  media_type: string;
  thumb_url: string | null;
  created_at: string;
};

export type BoxesViewData = ViewEnvelope<"boxes"> & {
  limits: BoxLimits;
  boxes: BoxSummary[];
};

export type BoxViewData = ViewEnvelope<"box"> & {
  limits: BoxLimits;
  box: BoxSummary;
  assets: BoxAsset[];
};

export type StyleSummary = {
  slug: string;
  name: string;
  provider: string | null;
  model: string | null;
  aspect_ratio: string | null;
  resolution: string | null;
  output_format: string | null;
  reference_count: number;
  reference_thumbs: Array<string | null>;
  console_url: string | null;
};

export type StyleReference = {
  reference_id: string;
  thumb_url: string | null;
};

export type StyleCandidate = {
  generation_id: string;
  index: number;
  scene: string;
  created_at_ms: number;
  thumb_url: string | null;
};

export type StyleDetailData = StyleSummary & {
  description: string;
  example_subject: string | null;
  quality: string | null;
  transparency: boolean | null;
  box: string | null;
  references: StyleReference[];
  made_with: StyleCandidate[];
};

export type StylesViewData = ViewEnvelope<"styles"> & {
  max_references: number;
  styles: StyleSummary[];
};

export type StyleViewData = ViewEnvelope<"style"> & {
  max_references: number;
  style: StyleDetailData;
};

export type ReceiptViewData = ViewEnvelope<"receipt"> & { action: string; summary: string; slug: string; not_added: string[] };

export type CutoutAuthor = "agent" | "person";

export type CutoutRating = "good" | "bad";

export type AgentWork = { action: "adjust" | "select"; started_at: string };

export type CutoutSettings = {
  method: string;
  edges: string;
  decontaminate_px: number;
  flat_tolerance: number;
  islands_min_px: number;
  fill_holes: boolean;
  feather_px: number;
};

export type CutoutVersion = {
  version: number;
  author: CutoutAuthor;
  method: string | null;
  created_at: string;
  restored_from: number | null;
  thumb_url?: string | null;
  rating?: CutoutRating;
};

export type CutoutSessionState = "open" | "done" | "ended";

export type CutoutSession = {
  session_id: string;
  generation_id: string;
  index: number;
  state: CutoutSessionState;
  expires_at: string;
  minutes_left: number;
  revision: number;
  version: number;
  method: string | null;
  settings: CutoutSettings;
  recuts_left: number;
  max_recuts: number;
  reopens_left: number;
  max_reopens: number;
  image_width: number;
  image_height: number;
  agent_active: boolean;
  agent_work?: AgentWork;
  versions: CutoutVersion[];
  timed_out?: boolean;
};

export type CutoutViewData = ViewEnvelope<"cutout"> & {
  now_ms: number;
  session: CutoutSession;
  source?: string;
  mask?: string;
};

export type AnyViewData =
  | GenerationsViewData
  | BoxesViewData
  | BoxViewData
  | StylesViewData
  | StyleViewData
  | CutoutViewData
  | ReceiptViewData;

export type ViewDataFor<Name extends ViewName> = Extract<AnyViewData, { view: Name }>;
