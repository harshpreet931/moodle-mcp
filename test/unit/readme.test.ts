import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { ALL_SETTINGS, FILE_SETTINGS, TEXT_INPUTS } from '../../src/config/settings.ts';
import { toolsets } from '../../src/tools/toolsets/index.ts';

const readme = await readFile(new URL('../../README.md', import.meta.url), 'utf8');
/** The cells of every table row, so that column widths do not matter. */
const rows = readme
  .split('\n')
  .filter((line) => line.startsWith('|'))
  .map((line) =>
    line
      .slice(1, -1)
      .split('|')
      .map((cell) => cell.trim()),
  );

test('the settings table says what the settings are', () => {
  const start = rows.findIndex(([first]) => first === 'Flag');
  const inFile = new Set(FILE_SETTINGS.map(([place]) => place));
  const expected = ALL_SETTINGS.map(([place, setting]) => {
    const inputs = TEXT_INPUTS.filter((input) => input.place === place);
    return [
      code(inputs.flatMap(({ flag }) => flag ?? [])),
      code(inputs.map(({ variable }) => variable)),
      code(inFile.has(place) ? [place] : []),
      code(setting.default === undefined ? [] : [showDefault(setting.default)]),
      setting.description,
    ];
  });
  assert.deepEqual(rows.slice(start + 2, start + 2 + expected.length), expected);
});

function code(values: string[]): string {
  return values.map((value) => `\`${value}\``).join('<br>');
}

/** Lists as they are typed; what is empty, or has no short form, as "none". */
function showDefault(value: unknown): string {
  if (Array.isArray(value)) return value.join(',') || 'none';
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  return 'none';
}

test('the toolset table names every toolset and whether it is on', () => {
  const start = rows.findIndex(([first]) => first === 'Toolset');
  const listed = rows.slice(start + 2, start + 2 + toolsets.length).map((row) => row.slice(0, 2));
  assert.deepEqual(
    listed,
    toolsets.map((set) => [set.name, set.default ? 'yes' : 'no']),
  );
});

test('the number of tools is right', () => {
  const count = toolsets.flatMap((set) => set.tools).length;
  assert.ok(readme.includes(`its own tools, ${count} of them`), `there are ${count}`);
});
