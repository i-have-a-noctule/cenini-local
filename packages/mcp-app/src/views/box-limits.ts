import type { BoxLimits, BoxSummary } from "./types";

const NEARLY_FULL_RATIO = 0.9;
const BYTES_PER_MEGABYTE = 1024 * 1024;

export function isNearlyFull(used: number, max: number): boolean {
  return max > 0 && used / max >= NEARLY_FULL_RATIO;
}

export function isBoxNearlyFull(box: BoxSummary, limits: BoxLimits): boolean {
  return isNearlyFull(box.image_count, limits.max_assets) || isNearlyFull(box.total_bytes, limits.max_box_bytes);
}

export function imagesLeftIn(box: BoxSummary, limits: BoxLimits): number {
  return Math.max(0, limits.max_assets - box.image_count);
}

export function formatMegabytes(bytes: number): string {
  const megabytes = bytes / BYTES_PER_MEGABYTE;
  const isUnderOneMegabyte = megabytes > 0 && megabytes < 1;
  return `${isUnderOneMegabyte ? megabytes.toFixed(1) : Math.round(megabytes)} MB`;
}
