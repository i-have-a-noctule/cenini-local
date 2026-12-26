export const ZOOM_STEP = 1.5;
export const WHEEL_STEP = 1.15;
export const MAX_SCALE = 8;
export const PIXELATED_SCALE = 2;
export const FIT_ZOOM = 1;

type Size = { width: number; height: number };

/** Where a point sits: its share of the stage, and its offset inside the scroll viewport. */
export type ZoomAnchor = { shareX: number; shareY: number; viewportX: number; viewportY: number };

/** The scale at which the whole image fits the viewport, padding included. */
export function fitScale(viewport: Size, image: Size, padding: number): number {
  return Math.min((viewport.width - padding) / image.width, (viewport.height - padding) / image.height);
}

/** Zoom is a multiplier of the fit scale: 1 shows the whole image, the most is MAX_SCALE pixels per image pixel. */
export function clampZoom(zoom: number, fit: number): number {
  return Math.max(FIT_ZOOM, Math.min(MAX_SCALE / fit, zoom));
}

/** The scroll offset that keeps the anchored image point under the same viewport point after a zoom. */
export function anchoredScroll(stageOffset: { left: number; top: number }, stageSize: Size, anchor: ZoomAnchor): { left: number; top: number } {
  return {
    left: stageOffset.left + anchor.shareX * stageSize.width - anchor.viewportX,
    top: stageOffset.top + anchor.shareY * stageSize.height - anchor.viewportY,
  };
}
