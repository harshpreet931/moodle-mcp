import { MoodleError } from '../../moodle/types.ts';

export interface Page<T> {
  items: T[];
  /** Pass back as `cursor` to continue. Absent on the last page. */
  next_cursor?: string;
  total?: number;
}

export interface PagePosition {
  /** Absolute position of `rows[0]`. */
  offset: number;
  /** Whether Moodle has rows after these. */
  hasMore: boolean;
  total?: number;
}

/** Room for the fields a tool returns next to its list. */
const ENVELOPE_CHARS = 1_000;

/**
 * Fits already-shaped rows into the size budget. `next_cursor` always points at the first row not
 * returned, so nothing is skipped when a page is cut short.
 */
export function page<T>(rows: T[], at: PagePosition, maxChars: number): Page<T> {
  const items: T[] = [];
  let left = maxChars - ENVELOPE_CHARS;
  for (const row of rows) {
    left -= JSON.stringify(row).length + 1;
    if (left < 0) break;
    items.push(row);
  }
  if (items.length === 0 && rows.length > 0) throw tooLarge(rows.length, at);
  const more = items.length < rows.length || at.hasMore;
  return {
    items,
    ...(more && { next_cursor: String(at.offset + items.length) }),
    ...(at.total !== undefined && { total: at.total }),
  };
}

/** Names the next position, because the caller could not page past this item otherwise. */
function tooLarge(rowCount: number, { offset, hasMore }: PagePosition): MoodleError {
  const skip = rowCount > 1 || hasMore ? `, or pass cursor "${offset + 1}" to skip the item` : '';
  return new MoodleError('result_too_large', 'The next item is larger than one answer may be.', {
    hint: `Ask for less detail${skip}.`,
  });
}

/** Position encoded by `page`; 0 when there is no cursor. */
export function readCursor(cursor: string | undefined): number {
  if (cursor === undefined) return 0;
  if (!/^\d{1,9}$/.test(cursor)) {
    throw new MoodleError('invalid_arguments', `"${cursor}" is not a cursor from this tool.`, {
      hint: 'Use next_cursor from the previous result, or leave cursor out to start again.',
    });
  }
  return Number(cursor);
}

/** Moodle counts in pages, a cursor in rows: an earlier answer may have ended inside a page. */
export function pageAt(offset: number, size: number): { page: number; skip: number } {
  return { page: Math.floor(offset / size), skip: offset % size };
}
