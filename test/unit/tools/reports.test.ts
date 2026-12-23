import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toolset } from '../../../src/tools/toolsets/reports.ts';
import type { ToolContext } from '../../../src/tools/types.ts';
import { fakeContext } from '../../support/fakes.ts';

const runReport = toolset.tools.find((tool) => tool.name === 'moodle_run_report');
assert.ok(runReport?.risk === 'read');

interface Rows {
  columns: string[];
  items: unknown[][];
  next_cursor?: string;
  note?: string;
}

const run = async (ctx: ToolContext, cursor?: string): Promise<Rows> =>
  runReport.output.parse(await runReport.run({ report_id: 1, cursor }, ctx)) as unknown as Rows;

const report = (rows: unknown[][], totalrowcount = rows.length) => ({
  details: { name: 'R' },
  data: { headers: ['Name &amp; id'], rows: rows.map((columns) => ({ columns })), totalrowcount },
});

test('cells are readable text, and plain values stay as they are', async () => {
  const ctx = fakeContext({
    core_reportbuilder_retrieve_report: report([
      ['<a href="https://x.example/u">Ann</a>'],
      ['snake_case*'],
      [7],
      [null],
    ]),
  });
  const { columns, items } = await run(ctx);
  assert.deepEqual(columns, ['Name & id']);
  assert.deepEqual(items, [['[Ann](https://x.example/u)'], ['snake_case*'], ['7'], [null]]);
});

test('following the cursor gives every row once, even when answers end inside a page', async () => {
  const all = Array.from({ length: 230 }, (_, i) => [`${i} ${'x'.repeat(100)}`]);
  const ctx = fakeContext(
    {
      core_reportbuilder_retrieve_report: ({ page, perpage }: { page: number; perpage: number }) =>
        report(all.slice(page * perpage, (page + 1) * perpage), all.length),
    },
    { maxResultChars: 8_000 },
  );
  const seen: unknown[][] = [];
  let cursor: string | undefined;
  do {
    const result = await run(ctx, cursor);
    seen.push(...result.items);
    cursor = result.next_cursor;
  } while (cursor !== undefined);
  assert.deepEqual(seen, all);
});

test('an empty report says that filters may be the reason', async () => {
  const ctx = fakeContext({ core_reportbuilder_retrieve_report: report([]) });
  assert.match((await run(ctx)).note ?? '', /filters/);
});
