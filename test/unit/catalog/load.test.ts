import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import type { MoodleDump, MoodleFunctionDump } from '../../../src/catalog/from-moodle.ts';
import { loadCatalog, mergeDump } from '../../../src/catalog/load.ts';

const dir = await mkdtemp(join(tmpdir(), 'catalog-'));
after(() => rm(dir, { recursive: true }));

const dumped = (name: string, description: string): MoodleFunctionDump => ({
  name,
  component: 'local_example',
  description,
  type: 'read',
  deprecated: false,
  parameters: { kind: 'object', desc: '', required: 1, nullable: false, keys: {} },
  returns: null,
});

const siteDump: MoodleDump = {
  release: '5.4 (site)',
  functions: [
    dumped('core_course_get_contents', 'Newer description'),
    dumped('local_example_get_llamas', 'Lists the llamas'),
  ],
};

test('the shipped catalogue loads without a dump', async () => {
  const catalog = await loadCatalog();
  assert.ok(catalog.all().length > 700);
  assert.equal(catalog.get('core_course_get_contents')?.risk, 'read');
  assert.equal(catalog.get('no_such_function'), undefined);
  assert.equal(catalog.get('constructor'), undefined);
});

test('a site dump replaces entries by name, keeping their reviewed risk', async () => {
  const path = join(dir, 'dump.json');
  await writeFile(path, JSON.stringify(siteDump));
  const shipped = await loadCatalog();
  const catalog = await loadCatalog({ dumpPath: path });

  assert.equal(catalog.release, '5.4 (site)');
  assert.equal(catalog.all().length, shipped.all().length + 1);
  const replaced = catalog.get('core_course_get_contents');
  assert.equal(replaced?.description, 'Newer description');
  assert.equal(replaced?.risk, 'read');
});

test("an unreviewed function is destructive whatever the site's dump calls it, and searchable", async () => {
  const catalog = mergeDump(await loadCatalog(), siteDump, {});
  assert.equal(catalog.get('local_example_get_llamas')?.risk, 'destructive');
  assert.equal(catalog.search({ query: 'llama' })[0]?.name, 'local_example_get_llamas');
});

test('an unusable dump is refused with its path', async () => {
  const missing = join(dir, 'missing.json');
  await assert.rejects(loadCatalog({ dumpPath: missing }), { message: /missing\.json.*ENOENT/ });

  const wrong = join(dir, 'wrong.json');
  await writeFile(wrong, '{"release":"5.3","functions":[{"name":"x"}]}');
  await assert.rejects(loadCatalog({ dumpPath: wrong }), {
    message: /wrong\.json.*export-functions\.php/,
  });
});
