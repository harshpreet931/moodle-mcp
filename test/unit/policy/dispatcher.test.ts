import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { FunctionSpec } from '../../../src/catalog/types.ts';
import type { PolicyConfig } from '../../../src/config/types.ts';
import { MoodleError } from '../../../src/moodle/types.ts';
import type { AuditEntry } from '../../../src/policy/audit.ts';
import { createDispatcher } from '../../../src/policy/dispatcher.ts';
import { createPolicy } from '../../../src/policy/policy.ts';
import type { Caller } from '../../../src/policy/types.ts';
import { fakeCatalog, fakeSpec, fakeTransport } from '../../support/fakes.ts';
import type { Responses } from '../../support/fakes.ts';

const input: FunctionSpec['input'] = {
  type: 'object',
  properties: { courseid: { type: 'integer' }, note: { type: 'string' } },
  required: ['courseid'],
  additionalProperties: false,
};

const output: FunctionSpec['output'] = { type: 'object' };

const specs = [
  fakeSpec({ name: 'core_get', risk: 'read', input, output }),
  fakeSpec({ name: 'core_update', risk: 'write', input }),
  fakeSpec({
    name: 'core_update_all',
    risk: 'write',
    input: {
      type: 'object',
      properties: { courses: { type: 'array', items: { type: 'integer' } } },
      additionalProperties: false,
    },
  }),
  fakeSpec({ name: 'core_delete', risk: 'destructive', input }),
  fakeSpec({ name: 'core_absent', risk: 'read' }),
  fakeSpec({ name: 'core_form', risk: 'write', flags: ['unusable'] }),
];

function setup(responses: Responses = {}, config: Partial<PolicyConfig> = {}) {
  const transport = fakeTransport(responses);
  const entries: AuditEntry[] = [];
  const dispatcher = createDispatcher({
    transport,
    catalog: fakeCatalog(specs),
    policy: createPolicy({
      access: 'destructive',
      allow: [],
      deny: [],
      unblock: [],
      confirm: 'risky',
      ...config,
    }),
    functions: new Set([
      'core_get',
      'core_update',
      'core_update_all',
      'core_delete',
      'core_form',
      'local_thing_do',
    ]),
    audit: (entry) => entries.push(entry),
  });
  return { dispatcher, transport, entries };
}

const caller = (ceiling: Caller['ceiling']): Caller => ({
  tool: 'moodle_test',
  ceiling,
  signal: new AbortController().signal,
});

test('availability tells unknown, absent, unusable and forbidden functions apart', () => {
  const { dispatcher } = setup({}, { access: 'read' });
  const why = (fn: string) => {
    const status = dispatcher.availability(fn);
    return status.available ? 'available' : status.why;
  };
  assert.equal(why('core_get'), 'available');
  assert.equal(why('core_nothing'), 'unknown');
  assert.equal(why('local_thing_do'), 'unknown');
  assert.equal(why('core_absent'), 'not_in_service');
  assert.equal(why('core_form'), 'unusable');
  assert.equal(why('core_update'), 'policy');
});

test('an undescribed plugin function says what the operator must do', () => {
  const status = setup().dispatcher.availability('local_thing_do');
  assert.ok(!status.available);
  assert.match(status.reason, /plugin.*export-functions\.php/s);
});

test('invalid arguments are refused with the parameters in the hint, and Moodle is not called', async () => {
  const { dispatcher, transport } = setup({ core_get: {} });
  await assert.rejects(
    dispatcher.call('core_get', { course: 2 }, caller('read')),
    (error: MoodleError) => {
      assert.equal(error.kind, 'invalid_arguments');
      assert.match(error.hint ?? '', /courseid: integer; note\?: string/);
      return true;
    },
  );
  assert.equal(transport.calls.length, 0);
});

test('a caller cannot exceed its ceiling even when the operator allows more', () => {
  const { dispatcher } = setup();
  assert.throws(() => dispatcher.check('core_update', { courseid: 2 }, caller('read')), {
    kind: 'policy_denied',
  });
});

test('a call that needs a person is refused until confirmed', async () => {
  const { dispatcher, transport } = setup({ core_delete: null });
  const args = { courseid: 2 };
  await assert.rejects(dispatcher.call('core_delete', args, caller('destructive')), {
    kind: 'policy_denied',
  });
  assert.equal(transport.calls.length, 0);
  await dispatcher.call('core_delete', args, caller('destructive'), { confirmed: true });
  assert.deepEqual(transport.calls, [{ fn: 'core_delete', args }]);
});

test('only a read may be repeated, and everything the caller chose reaches the transport', async () => {
  const { dispatcher, transport } = setup({ core_get: {}, core_update: null, core_delete: null });
  const args = { courseid: 2 };
  const asker = caller('destructive');
  await dispatcher.call('core_get', args, asker, { text: 'edit' });
  await dispatcher.call('core_update', args, asker);
  await dispatcher.call('core_delete', args, asker, { confirmed: true });
  const { signal } = asker;
  assert.deepEqual(transport.options, [
    { signal, readOnly: true, output, text: 'edit' },
    { signal, readOnly: false, output: null },
    { signal, readOnly: false, output: null },
  ]);
  assert.ok(transport.options.every((options) => options?.signal === signal));
});

test('warnings fail a write and never fail a read', async () => {
  const warnings = [{ warningcode: 'nopermission', message: 'Not yours' }];
  const { dispatcher } = setup({ core_get: { warnings }, core_update: warnings });
  const args = { courseid: 2 };
  assert.deepEqual(await dispatcher.call('core_get', args, caller('read')), { warnings });
  await assert.rejects(dispatcher.call('core_update', args, caller('write')), {
    code: 'nopermission',
    outcomeUnknown: true,
    message: /Not yours/,
  });
});

test('a warning about the only item of a list is a plain refusal', async () => {
  const warnings = [{ warningcode: 'nopermissions', message: 'Not yours' }];
  const { dispatcher } = setup({ core_update_all: { warnings } });
  const update = (...courses: number[]) =>
    dispatcher.call('core_update_all', { courses }, caller('write'));
  await assert.rejects(update(2), { kind: 'permission', outcomeUnknown: false });
  // One of the two may have been changed.
  await assert.rejects(update(2, 3), { kind: 'moodle', outcomeUnknown: true });
});

test('every call leaves one audit entry with ids but no text', async () => {
  const { dispatcher, entries } = setup({
    core_get: {},
    core_update: () => {
      throw new MoodleError('permission', 'No');
    },
  });
  const args = { courseid: 2, note: 'private words' };
  await dispatcher.call('core_get', args, caller('read'));
  await assert.rejects(dispatcher.call('core_update', args, caller('write')));
  await assert.rejects(dispatcher.call('core_delete', args, caller('read')));
  assert.deepEqual(
    entries.map(({ function: fn, outcome, error, ids }) => ({ fn, outcome, error, ids })),
    [
      { fn: 'core_get', outcome: 'ok', error: undefined, ids: { courseid: [2] } },
      { fn: 'core_update', outcome: 'error', error: 'permission', ids: { courseid: [2] } },
      { fn: 'core_delete', outcome: 'refused', error: 'policy_denied', ids: { courseid: [2] } },
    ],
  );
  assert.doesNotMatch(JSON.stringify(entries), /private words/);
});
