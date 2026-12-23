// Turns catalog/raw.json (dumped from a real Moodle), the reviewed classification and our own
// descriptions into the catalogue the server ships. Usage: npm run catalog
import { readFile, writeFile } from 'node:fs/promises';
import { buildCatalog, type Classification, type MoodleDump } from '../src/catalog/from-moodle.ts';
import { readOwnTexts, withOwnTexts } from './own-texts.ts';

const dir = new URL('../catalog/', import.meta.url);
const read = async (name: string): Promise<unknown> =>
  JSON.parse(await readFile(new URL(name, dir), 'utf8'));

const dump = (await read('raw.json')) as MoodleDump;
const classification = (await read('classification.json')) as Record<string, Classification>;

const unreviewed = dump.functions.filter((fn) => !(fn.name in classification));
if (unreviewed.length > 0) {
  console.warn(`Not in classification.json, treated as destructive:`);
  for (const fn of unreviewed) console.warn(`  ${fn.name}`);
}

const catalog = withOwnTexts(buildCatalog(dump, classification), await readOwnTexts());
// One function per line keeps diffs between Moodle releases readable.
const lines = catalog.functions.map((fn) => JSON.stringify(fn)).join(',\n');
await writeFile(
  new URL('catalog.json', dir),
  `{"release":${JSON.stringify(catalog.release)},"functions":[\n${lines}\n]}\n`,
);
console.log(`${catalog.functions.length} functions from Moodle ${catalog.release}`);
