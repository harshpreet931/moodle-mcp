import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PolicyConfig } from '../../../src/config/types.ts';
import { createPolicy, requireKnownNames, riskOf } from '../../../src/policy/policy.ts';
import { fakeSpec } from '../../support/fakes.ts';

const policy = (config: Partial<PolicyConfig> = {}) =>
  createPolicy({
    access: 'destructive',
    allow: [],
    deny: [],
    unblock: [],
    confirm: 'risky',
    ...config,
  });

const update = fakeSpec({
  name: 'core_courseformat_update_course',
  risk: 'write',
  riskByArgument: { arguments: ['action'], values: { cm_show: 'write' } },
});

test('access is a ceiling', () => {
  const write = fakeSpec({ name: 'core_x_update', risk: 'write' });
  assert.equal(policy({ access: 'read' }).permits(write).allowed, false);
  assert.equal(policy({ access: 'write' }).permits(write).allowed, true);
  assert.equal(policy({ access: 'read', allow: ['core_x_update'] }).permits(write).allowed, false);
});

test('patterns match whole names, and deny beats allow', () => {
  const spec = fakeSpec({ name: 'mod_forum_get_posts', risk: 'read' });
  const allows = (config: Partial<PolicyConfig>) => policy(config).permits(spec).allowed;
  assert.equal(allows({ allow: ['mod_forum_*'] }), true);
  assert.equal(allows({ allow: ['mod_forum'] }), false);
  assert.equal(allows({ allow: ['mod.forum*'] }), false);
  assert.equal(allows({ deny: ['*_posts'], allow: ['mod_forum_get_posts'] }), false);
});

test('blocked functions need unblock, which does not lift the other rules', () => {
  const spec = fakeSpec({
    name: 'tool_mobile_get_autologin_key',
    risk: 'write',
    flags: ['blocked'],
  });
  const unblock = [spec.name];
  assert.equal(policy({ allow: ['*'] }).permits(spec).allowed, false);
  assert.equal(policy({ unblock: ['tool_*'] }).permits(spec).allowed, false);
  assert.equal(policy({ unblock }).permits(spec).allowed, true);
  assert.equal(policy({ unblock, access: 'read' }).permits(spec).allowed, false);
  assert.equal(policy({ unblock, deny: ['tool_*'] }).permits(spec).allowed, false);
});

test('unusable functions are refused whatever the settings', () => {
  const spec = fakeSpec({ name: 'core_form_dynamic_form', risk: 'write', flags: ['unusable'] });
  assert.equal(policy({ unblock: [spec.name] }).permits(spec).allowed, false);
});

test('only an exact reviewed argument lowers the risk', () => {
  assert.equal(riskOf(update, { action: 'cm_show' }), 'write');
  for (const action of [
    'CM_SHOW',
    'cm_delete',
    'constructor',
    '__proto__',
    ['cm_show'],
    undefined,
  ]) {
    assert.equal(riskOf(update, { action }), 'destructive', String(action));
  }
  assert.equal(riskOf(update, Object.create({ action: 'cm_show' })), 'destructive');
});

test('several arguments are looked up together', () => {
  const spec = fakeSpec({
    name: 'core_update_inplace_editable',
    risk: 'write',
    riskByArgument: {
      arguments: ['component', 'itemtype'],
      values: { 'core_course/activityname': 'write' },
    },
  });
  assert.equal(riskOf(spec, { component: 'core_course', itemtype: 'activityname' }), 'write');
  assert.equal(riskOf(spec, { component: 'core_course/activityname' }), 'destructive');
});

test('a deciding argument may be a boolean, nested or left out', () => {
  const spec = fakeSpec({
    name: 'core_grades_update_grades',
    risk: 'write',
    riskByArgument: {
      arguments: ['itemdetails.deleted'],
      values: { '': 'write', false: 'write' },
    },
  });
  assert.equal(riskOf(spec, {}), 'write');
  assert.equal(riskOf(spec, { itemdetails: { hidden: 1 } }), 'write');
  assert.equal(riskOf(spec, { itemdetails: { deleted: false } }), 'write');
  for (const deleted of [true, 1, 'true', null, [false]]) {
    assert.equal(riskOf(spec, { itemdetails: { deleted } }), 'destructive', String(deleted));
  }
  assert.equal(riskOf(spec, { itemdetails: 'false' }), 'destructive');
});

test('a function that may be a write is permitted at write but its other uses are not', () => {
  const writer = policy({ access: 'write' });
  assert.equal(writer.permits(update).allowed, true);
  assert.equal(writer.decide(update, { action: 'cm_show' }).allowed, true);
  assert.equal(writer.decide(update, { action: 'cm_delete' }).allowed, false);
});

test('confirm chooses which calls need a person', () => {
  const read = fakeSpec({ name: 'a_get', risk: 'read' });
  const write = fakeSpec({ name: 'a_update', risk: 'write' });
  const send = fakeSpec({ name: 'a_send', risk: 'write', flags: ['sends'] });
  const assign = fakeSpec({ name: 'a_assign', risk: 'write', flags: ['privilege'] });
  const remove = fakeSpec({ name: 'a_delete', risk: 'destructive' });
  const asked = (confirm: PolicyConfig['confirm']) =>
    [read, write, send, assign, remove]
      .filter((spec) => {
        const decision = policy({ confirm }).permits(spec);
        return decision.allowed && decision.needsConfirmation;
      })
      .map((spec) => spec.name);
  assert.deepEqual(asked('risky'), ['a_send', 'a_assign', 'a_delete']);
  assert.deepEqual(asked('writes'), ['a_update', 'a_send', 'a_assign', 'a_delete']);
  assert.deepEqual(asked('never'), []);
});

test('a rule that matches no function stops the start, since it would silently do nothing', () => {
  const names = ['core_user_delete_users', 'mod_quiz_get_attempt'];
  const check = (rules: Partial<PolicyConfig>) =>
    requireKnownNames({ allow: [], deny: [], unblock: [], ...rules }, names);
  check({ allow: ['mod_*'], deny: ['core_user_delete_users'], unblock: ['mod_quiz_get_attempt'] });
  assert.throws(
    () => check({ deny: ['core_user_delete_user'] }),
    /"deny".*core_user_delete_user".*Did you mean "core_user_delete_users"/,
  );
  assert.throws(() => check({ allow: ['quiz_*'] }), /"allow".*quiz_\*/);
  assert.throws(() => check({ unblock: ['mod_*'] }), /"unblock"/);
});
