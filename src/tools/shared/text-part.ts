import { readCursor } from './page.ts';

export interface TextPart {
  text: string;
  next_cursor?: string;
}

/** Room for field names, and for a cursor. */
const ENVELOPE_CHARS = 200;
const MIN_PART_CHARS = 500;

/** What is left of the size budget once `rest` is in the result too. */
export function roomBeside(rest: object, maxChars: number): number {
  return maxChars - JSON.stringify(rest).length;
}

/** The part of a long text that starts at the cursor and fits, cut between lines when possible. */
export function textPart(text: string, cursor: string | undefined, maxChars: number): TextPart {
  const start = readCursor(cursor);
  const room = Math.max(maxChars - ENVELOPE_CHARS, MIN_PART_CHARS);
  let part = text.slice(start, start + room);
  // Quotes, line breaks and the like take more characters in JSON than in the text.
  while (JSON.stringify(part).length > room) {
    part = part.slice(0, Math.floor((part.length * room) / JSON.stringify(part).length) - 1);
  }
  const end = start + part.length;
  if (end >= text.length) return { text: part };
  const kept = part.slice(0, cutPoint(part));
  return { text: kept, next_cursor: String(start + kept.length) };
}

function cutPoint(part: string): number {
  const afterLine = part.lastIndexOf('\n') + 1;
  if (afterLine > part.length / 2) return afterLine;
  const endsInsidePair = /[\uD800-\uDBFF]$/.test(part);
  return endsInsidePair ? part.length - 1 : part.length;
}
