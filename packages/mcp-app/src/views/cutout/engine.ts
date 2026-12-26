import { MaskSizeMismatchError } from "../../errors";

export const UNDO_STEPS = 30;
export const UNDO_HISTORY_MAX_BYTES = 48 * 1024 * 1024;

const TOLERANCE_TO_CHANNEL = 2.55;

const BYTES_PER_PIXEL = 4;
const GREEN_OFFSET = 1;
const BLUE_OFFSET = 2;
const ALPHA_OFFSET = 3;
const CHANNEL_MAX = 255;
const PICKED = 1;
const BRUSH_STEP_SHARE = 0.25;
const MIN_BRUSH_STEP = 1;
const SELECTION_RED = 229;
const SELECTION_GREEN = 25;
const SELECTION_BLUE = 126;
const SELECTION_EDGE_ALPHA = 255;
const SELECTION_FILL_ALPHA = 84;

export type PixelBuffer = { readonly width: number; readonly height: number; readonly data: Uint8ClampedArray };
export type Point = { x: number; y: number };
type Rect = { x: number; y: number; width: number; height: number };
export type BrushMode = "erase" | "keep";
export type AreaEffect = "remove" | "keep";
export type WandSettings = { tolerance: number; contiguous: boolean };

type MaskPatch = { rect: Rect; alpha: Uint8ClampedArray };
type Stroke = { mode: BrushMode; size: number; last: Point; bounds: Rect | null };
type WandSelection = { seeds: Point[]; picked: Uint8Array };
type SeedColor = { red: number; green: number; blue: number };
type FloodBuffers = { visited: Uint8Array; pending: Int32Array };

export class CutoutEngine {
  readonly width: number;
  readonly height: number;
  readonly #source: Uint8ClampedArray;
  #mask: Uint8ClampedArray;
  #savedMask: Uint8ClampedArray;
  #undo: MaskPatch[] = [];
  #undoBytes = 0;
  #redo: MaskPatch[] = [];
  #savedDepth: number | null = 0;
  #selection: WandSelection | null = null;
  #stroke: Stroke | null = null;
  #maskBeforeStroke: Uint8ClampedArray | null = null;
  #changed: Rect | null;
  readonly #undoHistoryMaxBytes: number;

  constructor(source: PixelBuffer, mask: PixelBuffer, undoHistoryMaxBytes = UNDO_HISTORY_MAX_BYTES) {
    const isSameSize = source.width === mask.width && source.height === mask.height;
    if (!isSameSize) throw new MaskSizeMismatchError(sizeText(source), sizeText(mask));
    this.width = source.width;
    this.height = source.height;
    this.#source = source.data;
    this.#mask = maskFromPixels(mask);
    this.#savedMask = this.#mask.slice();
    this.#changed = this.fullRect;
    this.#undoHistoryMaxBytes = undoHistoryMaxBytes;
  }

  get fullRect(): Rect {
    return { x: 0, y: 0, width: this.width, height: this.height };
  }

  get canUndo(): boolean {
    return this.#undo.length > 0;
  }

  get canRedo(): boolean {
    return this.#redo.length > 0;
  }

  get hasEdits(): boolean {
    return this.#stroke !== null || this.#savedDepth !== this.#undo.length;
  }

  get selectedAreas(): number {
    return this.#selection?.seeds.length ?? 0;
  }

  select(seed: Point, wand: WandSettings, adding: boolean): void {
    const extended = adding ? this.#selection : null;
    const isAlreadySelected = extended?.picked[seed.y * this.width + seed.x] === PICKED;
    if (isAlreadySelected) return;
    const seeds = extended ? [...extended.seeds, seed] : [seed];
    this.#selection = { seeds, picked: wandSelection(this.#sourceBuffer, seeds, wand) };
  }

  reselect(wand: WandSettings): void {
    const seeds = this.#selection?.seeds;
    if (!seeds) return;
    this.#selection = { seeds, picked: wandSelection(this.#sourceBuffer, seeds, wand) };
  }

  clearSelection(): void {
    this.#selection = null;
  }

  applySelection(effect: AreaEffect): boolean {
    const selection = this.#selection;
    if (!selection || this.#stroke) return false;
    const bounds = pickedBounds(selection.picked, this.width);
    this.#selection = null;
    if (!bounds) return false;
    const before = this.#copyRect(this.#mask, bounds);
    const maskValue = effect === "keep" ? CHANNEL_MAX : 0;
    for (let row = bounds.y; row < bounds.y + bounds.height; row++) {
      for (let column = bounds.x; column < bounds.x + bounds.width; column++) {
        const index = row * this.width + column;
        if (selection.picked[index] === PICKED) this.#mask[index] = maskValue;
      }
    }
    this.#record({ rect: bounds, alpha: before });
    this.#markChanged(bounds);
    return true;
  }

  beginStroke(point: Point, size: number, mode: BrushMode): void {
    this.#maskBeforeStroke ??= new Uint8ClampedArray(this.#mask.length);
    this.#maskBeforeStroke.set(this.#mask);
    this.#stroke = { mode, size, last: point, bounds: null };
    this.#dab(point);
  }

  extendStroke(point: Point): void {
    const stroke = this.#stroke;
    if (!stroke) return;
    const distance = Math.hypot(point.x - stroke.last.x, point.y - stroke.last.y);
    const step = Math.max(MIN_BRUSH_STEP, stroke.size * BRUSH_STEP_SHARE);
    for (let travelled = step; travelled < distance; travelled += step) {
      const share = travelled / distance;
      this.#dab({
        x: stroke.last.x + (point.x - stroke.last.x) * share,
        y: stroke.last.y + (point.y - stroke.last.y) * share,
      });
    }
    this.#dab(point);
    stroke.last = point;
  }

  endStroke(): boolean {
    const stroke = this.#stroke;
    const maskBeforeStroke = this.#maskBeforeStroke;
    this.#stroke = null;
    if (!stroke?.bounds || !maskBeforeStroke) return false;
    this.#record({ rect: stroke.bounds, alpha: this.#copyRect(maskBeforeStroke, stroke.bounds) });
    return true;
  }

  undo(): boolean {
    const patch = this.#stroke ? undefined : this.#popUndo();
    if (!patch) return false;
    this.#redo.push(this.#swap(patch));
    return true;
  }

  redo(): boolean {
    const patch = this.#stroke ? undefined : this.#redo.pop();
    if (!patch) return false;
    this.#pushUndo(this.#swap(patch));
    return true;
  }

  /** Goes back to the saved mask; the edits stay one Undo away. */
  discard(): void {
    if (!this.hasEdits || this.#stroke) return;
    this.#installSaved(this.#savedMask.slice());
  }

  /** Installs a newer saved mask (another author's version); the edits stay one Undo away. */
  adoptMask(mask: PixelBuffer): void {
    const isSameSize = mask.width === this.width && mask.height === this.height;
    if (!isSameSize) throw new MaskSizeMismatchError(sizeText(this), sizeText(mask));
    this.#installSaved(maskFromPixels(mask));
  }

  maskSnapshot(): Uint8ClampedArray {
    return this.#mask.slice();
  }

  markSaved(sentMask: Uint8ClampedArray): void {
    this.#savedMask = sentMask;
    const isEditedSinceSent = !isSameMask(this.#mask, sentMask);
    if (isEditedSinceSent) {
      this.#savedDepth = null;
      return;
    }
    this.#resetHistory();
  }

  takeChangedRect(): Rect | null {
    const changed = this.#changed;
    this.#changed = null;
    return changed;
  }

  render(target: PixelBuffer, splitColumn: number, rect: Rect): void {
    for (let row = rect.y; row < rect.y + rect.height; row++) {
      for (let column = rect.x; column < rect.x + rect.width; column++) {
        const index = row * this.width + column;
        const offset = index * BYTES_PER_PIXEL;
        const sourceAlpha = this.#source[offset + ALPHA_OFFSET];
        const showsOriginal = column < splitColumn;
        target.data[offset] = this.#source[offset];
        target.data[offset + GREEN_OFFSET] = this.#source[offset + GREEN_OFFSET];
        target.data[offset + BLUE_OFFSET] = this.#source[offset + BLUE_OFFSET];
        target.data[offset + ALPHA_OFFSET] = showsOriginal
          ? sourceAlpha
          : Math.round((sourceAlpha * this.#mask[index]) / CHANNEL_MAX);
      }
    }
  }

  renderSelection(target: PixelBuffer): void {
    target.data.fill(0);
    const picked = this.#selection?.picked;
    if (!picked) return;
    for (let index = 0; index < picked.length; index++) {
      if (picked[index] !== PICKED) continue;
      const offset = index * BYTES_PER_PIXEL;
      target.data[offset] = SELECTION_RED;
      target.data[offset + GREEN_OFFSET] = SELECTION_GREEN;
      target.data[offset + BLUE_OFFSET] = SELECTION_BLUE;
      target.data[offset + ALPHA_OFFSET] = isPickedEdge(picked, index, this.width)
        ? SELECTION_EDGE_ALPHA
        : SELECTION_FILL_ALPHA;
    }
  }

  get #sourceBuffer(): PixelBuffer {
    return { width: this.width, height: this.height, data: this.#source };
  }

  #dab(center: Point): void {
    const stroke = this.#stroke;
    if (!stroke) return;
    const radius = stroke.size / 2;
    const maskValue = stroke.mode === "keep" ? CHANNEL_MAX : 0;
    const left = Math.max(0, Math.floor(center.x - radius));
    const right = Math.min(this.width - 1, Math.ceil(center.x + radius));
    const top = Math.max(0, Math.floor(center.y - radius));
    const bottom = Math.min(this.height - 1, Math.ceil(center.y + radius));
    if (left > right || top > bottom) return;
    for (let row = top; row <= bottom; row++) {
      for (let column = left; column <= right; column++) {
        const isInsideBrush = (column - center.x) ** 2 + (row - center.y) ** 2 <= radius * radius;
        if (isInsideBrush) this.#mask[row * this.width + column] = maskValue;
      }
    }
    const dabRect = { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
    stroke.bounds = unionRect(stroke.bounds, dabRect);
    this.#markChanged(dabRect);
  }

  #installSaved(saved: Uint8ClampedArray): void {
    this.#record({ rect: this.fullRect, alpha: this.#mask.slice() });
    this.#mask = saved;
    this.#savedMask = saved.slice();
    this.#savedDepth = this.#undo.length;
    this.#selection = null;
    this.#markChanged(this.fullRect);
  }

  #record(patch: MaskPatch): void {
    const isSavedStateOnRedo = this.#savedDepth !== null && this.#undo.length < this.#savedDepth;
    if (isSavedStateOnRedo) this.#savedDepth = null;
    this.#pushUndo(patch);
    this.#redo = [];
    while (this.#isHistoryOverLimit) this.#dropOldestStep();
  }

  get #isHistoryOverLimit(): boolean {
    const keepsMoreThanNewestStep = this.#undo.length > 1;
    const isOverLimit = this.#undo.length > UNDO_STEPS || this.#undoBytes > this.#undoHistoryMaxBytes;
    return keepsMoreThanNewestStep && isOverLimit;
  }

  #dropOldestStep(): void {
    const dropped = this.#undo.shift();
    if (!dropped) return;
    this.#undoBytes -= dropped.alpha.byteLength;
    const depth = this.#savedDepth;
    this.#savedDepth = depth === null || depth === 0 ? null : depth - 1;
  }

  #pushUndo(patch: MaskPatch): void {
    this.#undo.push(patch);
    this.#undoBytes += patch.alpha.byteLength;
  }

  #popUndo(): MaskPatch | undefined {
    const patch = this.#undo.pop();
    if (patch) this.#undoBytes -= patch.alpha.byteLength;
    return patch;
  }

  #swap(patch: MaskPatch): MaskPatch {
    const replaced = { rect: patch.rect, alpha: this.#copyRect(this.#mask, patch.rect) };
    const { rect, alpha } = patch;
    for (let row = 0; row < rect.height; row++) {
      const start = row * rect.width;
      this.#mask.set(alpha.subarray(start, start + rect.width), (rect.y + row) * this.width + rect.x);
    }
    this.#markChanged(rect);
    return replaced;
  }

  #copyRect(mask: Uint8ClampedArray, rect: Rect): Uint8ClampedArray {
    const copy = new Uint8ClampedArray(rect.width * rect.height);
    for (let row = 0; row < rect.height; row++) {
      const start = (rect.y + row) * this.width + rect.x;
      copy.set(mask.subarray(start, start + rect.width), row * rect.width);
    }
    return copy;
  }

  #markChanged(rect: Rect): void {
    this.#changed = unionRect(this.#changed, rect);
  }

  #resetHistory(): void {
    this.#undo = [];
    this.#undoBytes = 0;
    this.#redo = [];
    this.#savedDepth = 0;
    this.#selection = null;
  }
}

export function wandSelection(source: PixelBuffer, seeds: Point[], wand: WandSettings): Uint8Array {
  const pixelCount = source.width * source.height;
  const picked = new Uint8Array(pixelCount);
  const threshold = wand.tolerance * TOLERANCE_TO_CHANNEL;
  const flood = wand.contiguous ? { visited: new Uint8Array(pixelCount), pending: new Int32Array(pixelCount) } : null;
  for (const seed of seeds) {
    const seedIndex = seed.y * source.width + seed.x;
    if (picked[seedIndex] === PICKED) continue;
    if (flood) floodFrom(source, seedIndex, threshold, picked, flood);
    else pickEverywhere(source, seedIndex, threshold, picked);
  }
  return picked;
}

function floodFrom(
  source: PixelBuffer,
  seedIndex: number,
  threshold: number,
  picked: Uint8Array,
  { visited, pending }: FloodBuffers,
): void {
  const { width, data } = source;
  const pixelCount = picked.length;
  const seedColor = colorAt(data, seedIndex);
  visited.fill(0);
  let pendingCount = 0;
  pending[pendingCount++] = seedIndex;
  visited[seedIndex] = PICKED;
  while (pendingCount > 0) {
    const index = pending[--pendingCount];
    if (!isNearColor(data, index, seedColor, threshold)) continue;
    picked[index] = PICKED;
    const column = index % width;
    if (column > 0) pendingCount = queueUnvisited(index - 1, visited, pending, pendingCount);
    if (column < width - 1) pendingCount = queueUnvisited(index + 1, visited, pending, pendingCount);
    if (index >= width) pendingCount = queueUnvisited(index - width, visited, pending, pendingCount);
    if (index + width < pixelCount) pendingCount = queueUnvisited(index + width, visited, pending, pendingCount);
  }
}

function queueUnvisited(index: number, visited: Uint8Array, pending: Int32Array, pendingCount: number): number {
  if (visited[index] === PICKED) return pendingCount;
  visited[index] = PICKED;
  pending[pendingCount] = index;
  return pendingCount + 1;
}

function pickEverywhere(source: PixelBuffer, seedIndex: number, threshold: number, picked: Uint8Array): void {
  const seedColor = colorAt(source.data, seedIndex);
  for (let index = 0; index < picked.length; index++) {
    if (isNearColor(source.data, index, seedColor, threshold)) picked[index] = PICKED;
  }
}

function colorAt(data: Uint8ClampedArray, index: number): SeedColor {
  const offset = index * BYTES_PER_PIXEL;
  return { red: data[offset], green: data[offset + GREEN_OFFSET], blue: data[offset + BLUE_OFFSET] };
}

function isNearColor(data: Uint8ClampedArray, index: number, seedColor: SeedColor, threshold: number): boolean {
  const offset = index * BYTES_PER_PIXEL;
  const largestChannelDifference = Math.max(
    Math.abs(data[offset] - seedColor.red),
    Math.abs(data[offset + GREEN_OFFSET] - seedColor.green),
    Math.abs(data[offset + BLUE_OFFSET] - seedColor.blue),
  );
  return largestChannelDifference <= threshold;
}

function isPickedEdge(picked: Uint8Array, index: number, width: number): boolean {
  const column = index % width;
  const isOnImageEdge = column === 0 || column === width - 1 || index < width || index + width >= picked.length;
  if (isOnImageEdge) return true;
  return (
    picked[index - 1] !== PICKED ||
    picked[index + 1] !== PICKED ||
    picked[index - width] !== PICKED ||
    picked[index + width] !== PICKED
  );
}

function pickedBounds(picked: Uint8Array, width: number): Rect | null {
  let left = width;
  let right = -1;
  let top = -1;
  let bottom = -1;
  for (let index = 0; index < picked.length; index++) {
    if (picked[index] !== PICKED) continue;
    const column = index % width;
    const row = (index - column) / width;
    if (top < 0) top = row;
    bottom = row;
    left = Math.min(left, column);
    right = Math.max(right, column);
  }
  if (top < 0) return null;
  return { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
}

export function writeMaskPixels(mask: Uint8ClampedArray, target: PixelBuffer): void {
  for (let index = 0; index < mask.length; index++) {
    const offset = index * BYTES_PER_PIXEL;
    target.data.fill(mask[index], offset, offset + ALPHA_OFFSET);
    target.data[offset + ALPHA_OFFSET] = CHANNEL_MAX;
  }
}

function isSameMask(left: Uint8ClampedArray, right: Uint8ClampedArray): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index++) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

function maskFromPixels(mask: PixelBuffer): Uint8ClampedArray {
  const alpha = new Uint8ClampedArray(mask.width * mask.height);
  for (let index = 0; index < alpha.length; index++) {
    const offset = index * BYTES_PER_PIXEL;
    alpha[index] = Math.round((mask.data[offset] * mask.data[offset + ALPHA_OFFSET]) / CHANNEL_MAX);
  }
  return alpha;
}

function unionRect(current: Rect | null, added: Rect): Rect {
  if (!current) return added;
  const left = Math.min(current.x, added.x);
  const top = Math.min(current.y, added.y);
  const right = Math.max(current.x + current.width, added.x + added.width);
  const bottom = Math.max(current.y + current.height, added.y + added.height);
  return { x: left, y: top, width: right - left, height: bottom - top };
}

function sizeText(buffer: { width: number; height: number }): string {
  return `${buffer.width} × ${buffer.height}`;
}
