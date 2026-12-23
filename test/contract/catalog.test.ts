import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PLUGIN, readOwnTexts, withOwnTexts } from '../../scripts/own-texts.ts';
import {
  buildCatalog,
  type Classification,
  type MoodleDump,
} from '../../src/catalog/from-moodle.ts';
import type { CatalogFile, FunctionSpec } from '../../src/catalog/types.ts';
import type { JsonSchema } from '../../src/json-schema.ts';

// Here and not among the unit tests because raw.json comes from the dev Moodle and is not committed.
const read = async (name: string): Promise<unknown> =>
  JSON.parse(await readFile(new URL(`../../catalog/${name}`, import.meta.url), 'utf8'));

const dump = (await read('raw.json')) as MoodleDump;
const classification = (await read('classification.json')) as Record<string, Classification>;
const shipped = (await read('catalog.json')) as CatalogFile;
const fromMoodle = buildCatalog(dump, classification);

test('the shipped catalogue is built from the current dump, classification and texts', async () => {
  const built = withOwnTexts(fromMoodle, await readOwnTexts());
  assert.deepEqual(JSON.parse(JSON.stringify(built)), shipped, 'run npm run catalog');
});

/** Moodle's texts are under the GPL and this server is not. Shorter runs are hardly avoidable. */
const COPIED_WORDS = 7;

test('no shipped text is copied from Moodle', () => {
  const theirs = new Map(fromMoodle.functions.map((fn) => [fn.name, textsOf(fn)]));
  const copied = shipped.functions
    .filter((fn) => fn.component !== PLUGIN)
    .flatMap((fn) =>
      [...textsOf(fn)]
        .filter(([place, text]) => sharesRun(text, theirs.get(fn.name)?.get(place) ?? ''))
        .map(([place, text]) => `${fn.name} ${place}: ${text}`),
    );
  assert.deepEqual(copied, []);
});

test('the check for copies sees them', () => {
  assert.ok(
    sharesRun('It lists one two three four five six.', 'Lists "one", two three FOUR five six'),
  );
  assert.ok(!sharesRun('Lists one two three four', 'lists one two three four'));
});

/** By place: "" for the function itself, else the path of the argument. */
function textsOf(fn: FunctionSpec): Map<string, string> {
  return new Map([['', fn.description], ...argumentTexts(fn.input, 'input')]);
}

function argumentTexts(schema: JsonSchema, path: string): [string, string][] {
  return [
    ...(schema.description ? [[path, schema.description] as [string, string]] : []),
    ...Object.entries(schema.properties ?? {}).flatMap(([key, child]) =>
      argumentTexts(child, `${path}.${key}`),
    ),
    ...(schema.items ? argumentTexts(schema.items, `${path}[]`) : []),
  ];
}

function sharesRun(a: string, b: string): boolean {
  const known = new Set(runs(b));
  return runs(a).some((run) => known.has(run));
}

function runs(text: string): string[] {
  const words = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  return words
    .slice(COPIED_WORDS - 1)
    .map((_, start) => words.slice(start, start + COPIED_WORDS).join(' '));
}
