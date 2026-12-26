const BASE64_MARKER = ";base64,";

/** The bytes of a base64 data: URL as a Blob, or null when it is not one. */
export function dataUrlBlob(dataUrl: string): Blob | null {
  const markerAt = dataUrl.indexOf(BASE64_MARKER);
  const isBase64DataUrl = dataUrl.startsWith("data:") && markerAt > 0;
  if (!isBase64DataUrl) return null;
  const mediaType = dataUrl.slice("data:".length, markerAt);
  try {
    const binary = atob(dataUrl.slice(markerAt + BASE64_MARKER.length));
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    return new Blob([bytes], { type: mediaType });
  } catch {
    return null;
  }
}

export async function decodeDataUrl(dataUrl: string): Promise<ImageBitmap | null> {
  const blob = dataUrlBlob(dataUrl);
  if (blob === null) return null;
  try {
    return await createImageBitmap(blob);
  } catch {
    return null;
  }
}
