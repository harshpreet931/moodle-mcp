import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { loadCatalog } from '../../../src/catalog/load.ts';
import { SYNONYMS } from '../../../src/catalog/synonyms.ts';
import { toStems } from '../../../src/catalog/words.ts';

interface LabelledQuery {
  role: string;
  query: string;
  accept: string[];
}

const catalog = await loadCatalog();
const names = (query: string, limit = 5): string[] =>
  catalog.search({ query, limit }).map((fn) => fn.name);

test('plain-language queries find an acceptable function in the first five', async (t) => {
  const url = new URL('search-queries.json', import.meta.url);
  const queries = JSON.parse(await readFile(url, 'utf8')) as LabelledQuery[];
  assert.ok(queries.length >= 120);

  const misses = queries.filter(({ query, accept }) => {
    const found = names(query);
    return !accept.some((name) => found.includes(name));
  });
  for (const { query } of misses) t.diagnostic(`miss: "${query}" -> ${names(query).join(', ')}`);
  const recall = 1 - misses.length / queries.length;
  t.diagnostic(`recall@5 ${recall.toFixed(3)} over ${queries.length} queries`);
  assert.ok(recall >= 0.85, `recall@5 is ${recall.toFixed(3)}`);
});

test('an exact function name comes first', () => {
  for (const name of ['mod_assign_get_submissions', 'core_group_get_groups']) {
    assert.equal(names(name)[0], name);
  }
});

test('internal functions appear only when asked for', () => {
  const query = 'core_get_string';
  assert.ok(!names(query, 50).includes(query));
  assert.equal(catalog.search({ query, includeInternal: true })[0]?.name, query);
});

test('domain and risk narrow the results', () => {
  const forums = catalog.search({ query: 'delete', domain: 'forums', limit: 50 });
  assert.ok(forums.length > 0);
  assert.ok(forums.every((fn) => fn.domain === 'forums'));

  const reads = catalog.search({ query: 'course', risk: 'read', limit: 100 });
  assert.ok(reads.length > 0);
  assert.ok(reads.every((fn) => fn.risk === 'read' && !fn.riskByArgument));
});

test('a function whose arguments choose the risk is found at each risk it can have', () => {
  const found = (risk: 'read' | 'write' | 'destructive'): boolean =>
    catalog
      .search({ query: 'core_courseformat_update_course', risk })
      .some((fn) => fn.name === 'core_courseformat_update_course');
  assert.deepEqual([found('read'), found('write'), found('destructive')], [false, true, true]);
});

test('a query that matches nothing returns nothing', () => {
  assert.deepEqual(names('xylophone'), []);
  assert.deepEqual(names('  '), []);
});

test('a domain alone lists that domain', () => {
  const found = catalog.search({ query: '', domain: 'privacy', limit: 5 });
  assert.equal(found.length, 5);
  assert.ok(found.every((fn) => fn.domain === 'privacy'));
});

test('no two synonym entries are forms of the same word, which would hide one of them', () => {
  const seen = new Map<string, string>();
  for (const phrase of Object.keys(SYNONYMS)) {
    const key = toStems(phrase).join(' ');
    assert.equal(seen.get(key), undefined, `"${phrase}" repeats "${seen.get(key)}"`);
    seen.set(key, phrase);
  }
});

test('"note" is a word of its own, although its stem looks like "not"', () => {
  assert.ok(names('note').some((name) => name.startsWith('core_notes_')));
  assert.deepEqual(names('delete a note', 1), ['core_notes_delete_notes']);
  assert.deepEqual(names('is not'), []);
});

test('what is due is found without everything that has an action', () => {
  const found = names('due', 100);
  assert.ok(found.length > 0);
  assert.ok(!found.includes('core_ai_set_action'));
});

test('changing a due date leads to what can change it', () => {
  for (const query of ['change due date of assignment', 'change the deadline of an assignment']) {
    const found = names(query, 5);
    assert.ok(found.includes('mod_assign_save_overrides'), `${query}: ${found.join(', ')}`);
  }
});
