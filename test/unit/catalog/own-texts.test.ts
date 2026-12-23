import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { parseOwnTexts, readOwnTexts, withOwnTexts } from '../../../scripts/own-texts.ts';
import type { CatalogFile, FunctionSpec } from '../../../src/catalog/types.ts';

const spec = (name: string, component = 'moodle'): FunctionSpec => ({
  name,
  component,
  domain: 'groups',
  description: 'Moodle says',
  risk: 'read',
  flags: [],
  input: {
    type: 'object',
    description: 'Moodle says',
    properties: {
      ids: { type: 'array', description: 'Moodle says', items: { type: 'integer' } },
      members: {
        type: 'array',
        items: {
          type: 'object',
          // An argument may itself be called "description".
          properties: { description: { type: 'string', description: 'Moodle says', default: '' } },
          required: ['description'],
          additionalProperties: false,
        },
      },
    },
  },
  output: {
    type: 'object',
    description: 'Moodle says',
    properties: { id: { type: 'integer', description: 'Moodle says' } },
  },
  deprecated: false,
});
const file = (...functions: FunctionSpec[]): CatalogFile => ({ release: '5.3', functions });
const only = (catalog: CatalogFile): FunctionSpec => {
  assert.equal(catalog.functions.length, 1);
  return catalog.functions[0]!;
};

test('our texts replace all of the texts of Moodle and nothing else', () => {
  const texts = {
    groups: {
      get: {
        description: 'Lists groups.',
        input: { 'ids[]': 'Group id.', 'members[].description': 'Plain text.' },
      },
    },
  };
  const built = only(withOwnTexts(file(spec('get')), texts));
  assert.deepEqual(built, {
    ...spec('get'),
    description: 'Lists groups.',
    input: {
      type: 'object',
      properties: {
        ids: { type: 'array', items: { type: 'integer', description: 'Group id.' } },
        members: {
          type: 'array',
          items: {
            type: 'object',
            properties: { description: { type: 'string', description: 'Plain text.', default: '' } },
            required: ['description'],
            additionalProperties: false,
          },
        },
      },
    },
    output: { type: 'object', properties: { id: { type: 'integer' } } },
  });
});

test('our own plugin keeps the texts it has, except in the unread output', () => {
  const plugin = spec('bridge', 'local_mcpbridge');
  const built = only(withOwnTexts(file(plugin), {}));
  assert.equal(built.description, plugin.description);
  assert.deepEqual(built.input, plugin.input);
  assert.deepEqual(built.output, { type: 'object', properties: { id: { type: 'integer' } } });
});

test('everything missing or misnamed is listed at once', () => {
  const texts = {
    groups: {
      get: { description: 'Lists groups.', input: { id: 'Wrong.', 'members[].x': 'Wrong.', '': 'No.' } },
      gone: { description: 'Was removed.' },
    },
    users: { list: { description: 'In the file of another domain.' } },
  };
  assert.throws(() => withOwnTexts(file(spec('get'), spec('list')), texts), {
    message: [
      'catalog/descriptions does not match the functions of Moodle:',
      '  groups.json: get has no argument "id"',
      '  groups.json: get has no argument "members[].x"',
      '  groups.json: get has no argument ""',
      '  groups.json: list has no description',
      '  groups.json: gone is not a function of this domain',
      '  users.json: list is not a function of this domain',
    ].join('\n'),
  });
});

test('empty texts and misspelt keys are refused', () => {
  for (const text of [{ description: ' ' }, { description: 'A.', input: { a: '' } }, { descr: 'A.' }]) {
    assert.throws(() => parseOwnTexts({ groups: { get: text } }), /groups.*get/s);
  }
});

// These read what is shipped.

const shipped = JSON.parse(
  await readFile(new URL('../../../catalog/catalog.json', import.meta.url), 'utf8'),
) as CatalogFile;

test('every shipped function has a description', () => {
  assert.ok(shipped.functions.length > 700);
  const without = shipped.functions.filter((fn) => fn.description.trim() === '');
  assert.deepEqual(
    without.map((fn) => fn.name),
    [],
  );
});

test('shipped outputs carry no descriptions', () => {
  // As a text: a property called "description" has a schema there instead.
  const described = shipped.functions.filter((fn) =>
    JSON.stringify(fn.output).includes('"description":"'),
  );
  assert.deepEqual(
    described.map((fn) => fn.name),
    [],
  );
});

test('the shipped texts are those in catalog/descriptions', async () => {
  assert.deepEqual(withOwnTexts(shipped, await readOwnTexts()), shipped, 'run npm run catalog');
});
