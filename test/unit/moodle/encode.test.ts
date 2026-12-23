import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as fc from 'fast-check';
import { encodeArguments } from '../../../src/moodle/encode.ts';
import { MoodleError } from '../../../src/moodle/types.ts';

type Decoded = string | { [key: string]: Decoded };

/** Reads a form body the way PHP fills $_POST. Every container is an associative array in PHP. */
function phpDecode(body: string): Record<string, Decoded> {
  const root: Record<string, Decoded> = {};
  for (const [name, value] of new URLSearchParams(body)) {
    const path = name.split(/\]?\[|\]$/).filter((part) => part !== '');
    const last = path.pop();
    assert.ok(last !== undefined);
    let node = root;
    for (const key of path) {
      const child = node[key] ?? {};
      assert.ok(typeof child === 'object');
      node[key] = child;
      node = child;
    }
    node[last] = value;
  }
  return root;
}

/** What PHP should end up holding for a given argument. */
function asPhp(value: unknown): Decoded {
  if (typeof value === 'boolean') return value ? '1' : '0';
  if (typeof value !== 'object' || value === null) return String(value);
  return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, asPhp(child)]));
}

const encode = (args: Record<string, unknown>) =>
  new URLSearchParams(encodeArguments(args)).toString();

const rejects = (args: Record<string, unknown>) =>
  assert.throws(
    () => encodeArguments(args),
    (error) => error instanceof MoodleError && error.kind === 'invalid_arguments',
    JSON.stringify(args),
  );

const key = fc
  .stringMatching(/^[a-z][a-z0-9_-]{0,8}$/)
  .filter((name) => !/^(ws|moodlews)/.test(name));
const scalar = fc.oneof(
  fc.string({ unit: 'grapheme' }),
  fc.integer(),
  fc.boolean(),
  fc.double({ noNaN: true, noDefaultInfinity: true }),
);
const { tree } = fc.letrec((tie) => ({
  tree: fc.oneof(
    { maxDepth: 4 },
    scalar,
    fc.array(tie('tree'), { minLength: 1, maxLength: 4 }),
    fc.dictionary(key, tie('tree'), { minKeys: 1, maxKeys: 4 }),
  ),
}));

test('PHP reads back exactly the arguments that were given', async () => {
  await fc.assert(
    fc.property(fc.dictionary(key, tree), (args) => {
      assert.deepEqual(phpDecode(encode(args)), asPhp(args));
    }),
  );
});

test('uses PHP brackets, and 1 or 0 for booleans', () => {
  const args = {
    courses: [{ id: 2, visible: true }],
    options: { deep: { off: false } },
    ids: [7, 8],
  };
  assert.deepEqual(encodeArguments(args), [
    ['courses[0][id]', '2'],
    ['courses[0][visible]', '1'],
    ['options[deep][off]', '0'],
    ['ids[0]', '7'],
    ['ids[1]', '8'],
  ]);
});

test('leaves out undefined', () => {
  assert.deepEqual(encodeArguments({ a: undefined, b: { c: undefined, d: 1 } }), [['b[d]', '1']]);
});

test('rejects keys that PHP could read as something else, at any depth', () => {
  const hostile = [
    ' wsfunction',
    'wsfunction\0x',
    'action\0',
    'ws.function',
    'a[b',
    'a]b',
    'a&wsfunction=x',
    '',
    'é',
    'id\n',
  ];
  for (const name of hostile) {
    rejects({ [name]: 1 });
    rejects({ options: [{ [name]: 1 }] });
  }
});

test('rejects protocol fields at the top level only', () => {
  const names = ['wstoken', 'WSToken', 'wsfunction', 'moodlewsrestformat', 'moodlewssettingraw'];
  for (const name of names) rejects({ [name]: 'x' });
  assert.deepEqual(encodeArguments({ options: { wstoken: 'x' } }), [['options[wstoken]', 'x']]);
});

test('rejects values a form cannot express instead of dropping them', () => {
  for (const value of [null, [], {}, [undefined], NaN, Infinity, () => 1, new Date(0)]) {
    rejects({ value });
    rejects({ list: [{ value }] });
  }
});

test('refuses to store the mask that stands for a credential', () => {
  rejects({ options: [{ name: 'password', value: '[redacted]' }] });
  assert.equal(encodeArguments({ text: 'The name was [redacted].' }).length, 1);
});

test('names the argument that is wrong', () => {
  assert.throws(() => encodeArguments({ courses: [{ id: null }] }), /courses\[0\]\[id\]/);
});

test('rejects more fields than PHP is sure to read', () => {
  rejects({ ids: Array.from({ length: 5000 }, (_, id) => id) });
});
