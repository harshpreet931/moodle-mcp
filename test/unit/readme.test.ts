import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { ALL_SETTINGS, FILE_SETTINGS, TEXT_INPUTS } from '../../src/config/settings.ts';
import { toolsets } from '../../src/tools/toolsets/index.ts';

const root = new URL('../../', import.meta.url);
const read = (path: string): Promise<string> => readFile(new URL(path, root), 'utf8');
const readme = await read('README.md');
const settings = await read('docs/settings.md');
/** The cells of every table row, so that column widths do not matter. */
const rows = settings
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
  for (const page of [readme, settings]) {
    assert.ok(page.includes(`its own tools, ${count} of them`), `there are ${count}`);
  }
});

test('the README names only tools that exist', () => {
  const known = new Set(toolsets.flatMap((set) => set.tools).map((tool) => tool.name));
  const named = readme.match(/\bmoodle_[a-z_]+/g) ?? [];
  assert.ok(named.length > 0);
  assert.deepEqual(
    named.filter((name) => !known.has(name)),
    [],
  );
});

test('links between the pages lead somewhere', async () => {
  const docs = (await readdir(new URL('docs/', root))).filter((name) => name.endsWith('.md'));
  for (const page of ['README.md', 'CONTRIBUTING.md', ...docs.map((name) => `docs/${name}`)]) {
    const text = await read(page);
    const links = [...text.matchAll(/\]\(([^)\s]+)\)|\b(?:src|srcset)="([^"]+)"/g)];
    for (const link of links.map(([, target, image]) => target ?? image ?? '')) {
      if (/^https?:/.test(link)) continue;
      const target = new URL(link, new URL(page, root));
      const anchor = target.hash.slice(1);
      target.hash = '';
      // oxlint-disable-next-line no-await-in-loop
      const found = await readFile(target, 'utf8').catch(() => undefined);
      assert.ok(found !== undefined, `${page} links to ${link}, which does not exist`);
      if (anchor) assert.ok(anchors(found).includes(anchor), `${page} links to ${link}`);
    }
  }
});

/** What GitHub makes of the headings. */
function anchors(markdown: string): string[] {
  return [...markdown.matchAll(/^#+ (.+)$/gm)].map(([, heading = '']) =>
    heading
      .toLowerCase()
      .replaceAll(/[^\p{L}\p{N} _-]/gu, '')
      .replaceAll(' ', '-'),
  );
}
