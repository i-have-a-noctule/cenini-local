// The same patterns and dark-text rule as apps/web/src/features/styles/domain.ts. Keep the two in step.
const HEX_COLOR = /#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![0-9a-z])/gi;
const RGB_COLOR = /rgba?\(\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*(?:[,/]\s*([\d.]+%?)\s*)?\)/gi;
const MAX_CHANNEL = 255;
const HEX_RADIX = 16;
const SHORT_HEX_MAX_DIGITS = 4;
const HEX_BYTE_DIGITS = 2;
const RED_LUMA_WEIGHT = 0.299;
const GREEN_LUMA_WEIGHT = 0.587;
const BLUE_LUMA_WEIGHT = 0.114;
const DARK_BRIGHTNESS = 140;

type Rgb = { r: number; g: number; b: number };

/** A color code in a description. key is "#RRGGBB" for every spelling of one color, alpha dropped. */
export type ColorCode = { start: number; end: number; text: string; color: string; key: string; isDark: boolean };

export type DescriptionSegment = { text: string; code: ColorCode | null };

function hexRgb(text: string): Rgb {
  const digits = text.slice(1);
  const pairs = digits.length <= SHORT_HEX_MAX_DIGITS ? [...digits].map((digit) => digit + digit) : (digits.match(/../g) ?? []);
  const [r, g, b] = pairs.map((pair) => parseInt(pair, HEX_RADIX));
  return { r, g, b };
}

function hexByte(channel: number): string {
  return channel.toString(HEX_RADIX).padStart(HEX_BYTE_DIGITS, "0").toUpperCase();
}

function colorCode(start: number, text: string, color: string, { r, g, b }: Rgb): ColorCode {
  const brightness = RED_LUMA_WEIGHT * r + GREEN_LUMA_WEIGHT * g + BLUE_LUMA_WEIGHT * b;
  return {
    start,
    end: start + text.length,
    text,
    color,
    key: `#${hexByte(r)}${hexByte(g)}${hexByte(b)}`,
    isDark: brightness < DARK_BRIGHTNESS,
  };
}

/** Every hex and rgb() color code in a description, in the order written. */
export function colorCodes(description: string): ColorCode[] {
  const codes: ColorCode[] = [];
  for (const match of description.matchAll(HEX_COLOR)) {
    codes.push(colorCode(match.index, match[0], match[0].toUpperCase(), hexRgb(match[0])));
  }
  for (const match of description.matchAll(RGB_COLOR)) {
    const [r, g, b] = match.slice(1, 4).map(Number);
    const isOutOfRange = [r, g, b].some((channel) => channel > MAX_CHANNEL);
    if (isOutOfRange) continue;
    codes.push(colorCode(match.index, match[0], `rgb(${r}, ${g}, ${b})`, { r, g, b }));
  }
  return codes.sort((left, right) => left.start - right.start);
}

export function descriptionSegments(description: string): DescriptionSegment[] {
  const segments: DescriptionSegment[] = [];
  let cursor = 0;
  for (const code of colorCodes(description)) {
    if (code.start > cursor) segments.push({ text: description.slice(cursor, code.start), code: null });
    segments.push({ text: code.text, code });
    cursor = code.end;
  }
  if (cursor < description.length) segments.push({ text: description.slice(cursor), code: null });
  return segments;
}

/** One code per color however it is spelled, in the order first written. */
export function uniqueColors(description: string): ColorCode[] {
  const byKey = new Map<string, ColorCode>();
  for (const code of colorCodes(description)) if (!byKey.has(code.key)) byKey.set(code.key, code);
  return [...byKey.values()];
}
