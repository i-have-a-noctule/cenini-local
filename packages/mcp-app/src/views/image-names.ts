const LETTER_A = 65;
const LETTER_COUNT = 26;

export function imageLetter(position: number): string {
  const letter = String.fromCharCode(LETTER_A + (position % LETTER_COUNT));
  return position < LETTER_COUNT ? letter : imageLetter(Math.floor(position / LETTER_COUNT) - 1) + letter;
}

/** The reference string every Cenini image argument takes for an image of a generation. */
export function generationRef(generationId: string, index: number): string {
  return `gen_${generationId}#${index}`;
}
