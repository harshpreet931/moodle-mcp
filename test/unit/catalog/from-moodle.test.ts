import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type MoodleDescription, toJsonSchema } from '../../../src/catalog/from-moodle.ts';

const optional = (type: string, value: unknown): MoodleDescription => ({
  kind: 'value',
  desc: '',
  required: 0,
  default: value,
  nullable: false,
  type,
});

test('defaults have the declared type, though PHP states many of them loosely', () => {
  const defaultOf = (node: MoodleDescription) => toJsonSchema(node, 'input').default;
  assert.equal(defaultOf(optional('int', '1')), 1);
  assert.equal(defaultOf(optional('bool', 0)), false);
  assert.equal(defaultOf(optional('bool', '1')), true);
  assert.equal(defaultOf(optional('text', 100)), '100');
  assert.deepEqual(defaultOf({ ...optional('', []), kind: 'object', keys: {} }), {});
});

test('defaults that depend on when the dump was made are left out', () => {
  assert.ok(!('default' in toJsonSchema(optional('int', 1_797_947_630), 'input')));
  assert.ok(!('default' in toJsonSchema(optional('int', null), 'input')));
});
