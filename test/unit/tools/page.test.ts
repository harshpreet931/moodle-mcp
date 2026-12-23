import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MoodleError } from '../../../src/moodle/types.ts';
import { page, readCursor } from '../../../src/tools/shared/page.ts';

const MAX_CHARS = 1_500;
const row = (id: number, size = 100) => ({ id, text: 'x'.repeat(size) });

test('following the cursors yields every row once', () => {
  const rows = Array.from({ length: 30 }, (_, id) => row(id));
  const seen: number[] = [];
  let cursor: string | undefined;
  do {
    const offset = readCursor(cursor);
    const { items, next_cursor } = page(
      rows.slice(offset, offset + 10),
      { offset, hasMore: offset + 10 < rows.length },
      MAX_CHARS,
    );
    seen.push(...items.map(({ id }) => id));
    cursor = next_cursor;
  } while (cursor !== undefined);
  assert.deepEqual(
    seen,
    rows.map(({ id }) => id),
  );
});

test('an item too large for any page can be passed over', () => {
  assert.throws(
    () => page([row(7, 2_000), row(8)], { offset: 7, hasMore: false }, MAX_CHARS),
    (error) =>
      error instanceof MoodleError &&
      error.kind === 'result_too_large' &&
      /cursor "8"/.test(error.hint ?? ''),
  );
});
