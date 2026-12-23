import * as z from 'zod/v4';
import { MoodleError } from '../moodle/types.ts';

/** Room for the function name and the truncation note. */
const ENVELOPE_CHARS = 600;

export const truncation = z.strictObject({
  reason: z.string(),
  total: z.int().optional().describe('Length of the whole list'),
  next_offset: z.int().optional().describe('Pass as offset to continue'),
});

export interface Fitted {
  result: unknown;
  truncated?: z.output<typeof truncation>;
}

export interface Selection {
  fields?: string[] | undefined;
  offset?: number | undefined;
  limit?: number | undefined;
}

type Json = Record<string, unknown>;

interface MainList {
  rows: unknown[];
  /** Key of the list in the result; undefined when the result is the list. */
  key: string | undefined;
}

/**
 * Fits what Moodle returned into the budget by leaving out whole items of its main list, never by
 * cutting inside one. `repeatable` is false after a change: continuing would make it again.
 */
export function fitResult(
  raw: unknown,
  selection: Selection,
  maxChars: number,
  repeatable: boolean,
): Fitted {
  const value = selection.fields ? pickFields(raw, selection.fields) : raw;
  const list = findMainList(value);
  if (!list) return { result: requireFit(value, maxChars) };

  const { rows } = list;
  const start = selection.offset ?? 0;
  const wanted = rows.slice(start, start + (selection.limit ?? rows.length));
  const room = maxChars - ENVELOPE_CHARS - sizeOf(withRows(value, list, []));
  const items = takeWhileFits(wanted, room);
  if (items.length === 0 && wanted.length > 0) throw tooLarge();

  const result = withRows(value, list, items);
  const next = start + items.length;
  if (next >= rows.length) return { result };
  const what = list.key === undefined ? 'items' : `"${list.key}"`;
  const cause = items.length < wanted.length ? 'to stay within the size limit' : 'as asked';
  const note = repeatable
    ? 'Continue with next_offset as the offset of moodle_call_read_function, or choose fewer fields.'
    : 'The change is complete; do not repeat the call to see the rest.';
  return {
    result,
    truncated: {
      reason: `Showing ${items.length} of ${rows.length} ${what} ${cause}. ${note}`,
      total: rows.length,
      ...(repeatable && { next_offset: next }),
    },
  };
}

/** The longest list by size, which is the one worth paging. Warnings are always kept whole. */
function findMainList(value: unknown): MainList | undefined {
  if (Array.isArray(value)) return { rows: value, key: undefined };
  if (!isObject(value)) return undefined;
  let main: MainList | undefined;
  let mainSize = 0;
  for (const [key, rows] of Object.entries(value)) {
    if (!Array.isArray(rows) || key === 'warnings') continue;
    const size = sizeOf(rows);
    if (size <= mainSize) continue;
    main = { rows, key };
    mainSize = size;
  }
  return main;
}

function withRows(value: unknown, { key }: MainList, rows: unknown[]): unknown {
  return key === undefined ? rows : { ...(value as Json), [key]: rows };
}

function takeWhileFits(rows: unknown[], room: number): unknown[] {
  let left = room;
  const end = rows.findIndex((row) => (left -= sizeOf(row) + 1) < 0);
  return end === -1 ? rows : rows.slice(0, end);
}

/** Fields name properties of the listed items or, when no item has any of them, of the result. */
function pickFields(raw: unknown, fields: string[]): unknown {
  if (typeof raw !== 'object' || raw === null) return raw;
  const list = findMainList(raw);
  if (list && list.rows.some((row) => hasAny(row, fields))) {
    return withRows(
      raw,
      list,
      list.rows.map((row) => pick(row, fields)),
    );
  }
  if (hasAny(raw, fields)) return pick(raw, fields);
  if (list?.rows.length === 0) return raw;

  const known = [...keysOf(raw), ...keysOf(list?.rows[0])];
  throw new MoodleError('invalid_arguments', `The result has none of: ${fields.join(', ')}.`, {
    ...(known.length > 0 && { hint: `It has: ${[...new Set(known)].join(', ')}.` }),
  });
}

function pick(value: unknown, fields: string[]): unknown {
  if (!isObject(value)) return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => fields.includes(key)));
}

function hasAny(value: unknown, fields: string[]): boolean {
  return isObject(value) && fields.some((field) => Object.hasOwn(value, field));
}

function keysOf(value: unknown): string[] {
  return isObject(value) ? Object.keys(value) : [];
}

function requireFit(value: unknown, maxChars: number): unknown {
  if (sizeOf(value) > maxChars - ENVELOPE_CHARS) throw tooLarge();
  return value;
}

function tooLarge(): MoodleError {
  return new MoodleError('result_too_large', 'The result is larger than one answer may be.', {
    hint: 'Ask for less: name the fields you need, or use arguments that narrow the result.',
  });
}

function sizeOf(value: unknown): number {
  return JSON.stringify(value)?.length ?? 0;
}

function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
