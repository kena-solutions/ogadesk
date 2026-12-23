/**
 * Make an AI reply read like a person typed it: no em dashes, en dashes or
 * double hyphens used as punctuation. The prompt asks the model not to use
 * them; this catches the times it does anyway.
 *
 * - A dash between words becomes a comma ("thanks — I've" -> "thanks, I've").
 * - An en dash between digits is a range and becomes a hyphen ("9–5" -> "9-5").
 * - Normal hyphens (well-known, URLs, negative numbers) are left alone.
 */
export function stripDashes(text: string): string {
  return text
    .replace(/(\d)\s*–\s*(\d)/g, '$1-$2')
    .replace(/\s*(?:—|–|--+)\s*/g, ', ')
    .replace(/,\s*,/g, ',')
    .replace(/,\s+([.!?,;:])/g, '$1')
    .replace(/[ \t]+$/gm, '')
}
