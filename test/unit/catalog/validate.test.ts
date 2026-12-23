import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { JsonSchema } from '../../../src/json-schema.ts';
import { validateArguments } from '../../../src/catalog/validate.ts';

const schema: JsonSchema = {
  type: 'object',
  properties: {
    courseid: { type: 'integer' },
    visible: { type: 'boolean', default: true },
    format: { type: 'string', pattern: '^[a-z]*$' },
    sort: { type: 'string', enum: ['asc', 'desc'] },
    users: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        properties: { email: { type: 'string' }, score: { type: 'number' } },
        required: ['email'],
        additionalProperties: false,
      },
    },
  },
  required: ['courseid'],
  additionalProperties: false,
};

test('valid arguments have no problems and gain no defaults', () => {
  const args = { courseid: 2, users: [{ email: 'a@example.com', score: 1.5 }] };
  const before = structuredClone(args);
  assert.deepEqual(validateArguments(schema, args), []);
  assert.deepEqual(args, before);
});

test('every problem is reported with its path', () => {
  const problems = validateArguments(schema, {
    visible: 'yes',
    format: 'A1',
    sort: 'up',
    users: [{ score: 'high' }],
  });
  assert.deepEqual(problems, [
    'courseid: required',
    'visible: expected boolean, got string',
    'format: must match ^[a-z]*$',
    'sort: must be one of "asc", "desc"',
    'users[0].email: required',
    'users[0].score: expected number, got string',
  ]);
});

test('unknown keys are rejected, with the nearest name when there is one', () => {
  assert.deepEqual(validateArguments(schema, { courseid: 2, usres: [], zebra: 1 }), [
    'usres: unknown, did you mean "users"?',
    'zebra: unknown',
  ]);
});

test('names inherited from Object.prototype are not mistaken for declared or supplied ones', () => {
  assert.deepEqual(validateArguments(schema, JSON.parse('{"courseid":1,"__proto__":{"a":1}}')), [
    '__proto__: unknown',
  ]);
  const needsConstructor: JsonSchema = {
    type: 'object',
    properties: { constructor: { type: 'string' } },
    required: ['constructor'],
  };
  assert.deepEqual(validateArguments(needsConstructor, {}), ['constructor: required']);
});

test('integers must be whole numbers; null, arrays and objects are told apart', () => {
  assert.deepEqual(validateArguments(schema, { courseid: 1.5 }), [
    'courseid: expected integer, got number',
  ]);
  assert.deepEqual(validateArguments(schema, { courseid: null, users: {} }), [
    'courseid: expected integer, got null',
    'users: expected array, got object',
  ]);
  assert.deepEqual(validateArguments(schema, { courseid: 1, users: [] }), [
    'users: needs at least 1 item',
  ]);
  assert.deepEqual(validateArguments(schema, [1]), ['arguments: expected object, got array']);
  assert.deepEqual(validateArguments(schema, undefined), [
    'arguments: expected object, got nothing',
  ]);
});

test('undefined counts as absent, as it does when the call is encoded', () => {
  assert.deepEqual(validateArguments(schema, { courseid: undefined }), ['courseid: required']);
  assert.deepEqual(validateArguments(schema, { courseid: 1, sort: undefined }), []);
});
