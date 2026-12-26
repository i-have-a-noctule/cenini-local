export type PlannedImage = { scene: string; aspectRatio: string | null };

export const NO_PLANNED_IMAGES: readonly PlannedImage[] = [];

/** Reads the generate_image arguments: one `scene`, or `images[]` whose items fall back to the shared `aspect_ratio`. */
export function plannedImagesOf(args: unknown): PlannedImage[] {
  if (!isRecord(args)) return [];
  const sharedAspectRatio = optionalString(args.aspect_ratio);
  if (Array.isArray(args.images)) {
    return args.images.filter(isRecord).flatMap((item) => plannedImageOf(item, sharedAspectRatio));
  }
  return plannedImageOf(args, null);
}

function plannedImageOf(source: Record<string, unknown>, fallbackAspectRatio: string | null): PlannedImage[] {
  if (typeof source.scene !== "string") return [];
  return [{ scene: source.scene, aspectRatio: optionalString(source.aspect_ratio) ?? fallbackAspectRatio }];
}

function optionalString(candidate: unknown): string | null {
  return typeof candidate === "string" ? candidate : null;
}

function isRecord(candidate: unknown): candidate is Record<string, unknown> {
  return typeof candidate === "object" && candidate !== null && !Array.isArray(candidate);
}
