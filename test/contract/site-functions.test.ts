import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addSiteFunctions } from '../../src/app/site-functions.ts';
import { createCatalog, loadCatalog } from '../../src/catalog/load.ts';
import { createTransport } from '../../src/moodle/client.ts';
import { Secret } from '../../src/moodle/secret.ts';
import { loadSiteInfo } from '../../src/moodle/site.ts';
import { manifest } from './manifest.ts';

test('the companion plugin describes functions the catalogue lacks', async () => {
  const transport = createTransport({
    url: manifest.url,
    token: new Secret(manifest.tokens.teacher1 ?? ''),
    timeoutMs: 30_000,
    maxConcurrency: 1,
  });
  const site = await loadSiteInfo(transport);
  const full = await loadCatalog();
  const absent = ['core_course_get_contents', 'core_notes_delete_notes'];
  const partial = createCatalog({
    release: full.release,
    functions: full.all().filter((spec) => !absent.includes(spec.name)),
  });

  const completed = await addSiteFunctions(partial, site, transport);
  for (const name of absent) {
    assert.ok(completed.get(name)?.description);
    // The site sends Moodle's texts, the catalogue has our own. All else is the same.
    assert.deepEqual(withoutTexts(completed.get(name)), withoutTexts(full.get(name)));
  }
});

function withoutTexts(spec: unknown): unknown {
  // An argument may itself be called "description"; then the value is its schema, not a text.
  const json = JSON.stringify(spec, (key, value: unknown) =>
    key === 'description' && typeof value === 'string' ? undefined : value,
  );
  return JSON.parse(json);
}
