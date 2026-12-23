import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toolset } from '../../../src/tools/toolsets/groups.ts';
import type { ToolContext } from '../../../src/tools/types.ts';
import { fakeContext } from '../../support/fakes.ts';

const people = [
  { id: 6, fullname: 'Ann' },
  { id: 7, fullname: 'Bob' },
];
const red = { id: 3, courseid: 2, name: 'Red &amp; blue', description: '' };

const moodle = {
  core_course_get_courses_by_field: { courses: [{ id: 2, fullname: 'Biology' }] },
  core_enrol_get_enrolled_users: people,
  core_user_get_users_by_field: people,
  core_group_get_groups: [red],
  core_group_get_course_groups: [red, { ...red, id: 4, name: 'Green' }],
  core_group_get_group_members: ({ groupids }: { groupids: number[] }) =>
    groupids.map((groupid) => ({ groupid, userids: groupid === 3 ? [6, 9] : [] })),
};

function plan(name: string, input: Record<string, unknown>, ctx: ToolContext) {
  const tool = toolset.tools.find((each) => each.name === name);
  assert.ok(tool && tool.risk !== 'read');
  return tool.plan(tool.input.parse(input), ctx);
}

function list(input: Record<string, unknown>, ctx: ToolContext) {
  const tool = toolset.tools.find((each) => each.name === 'moodle_list_groups');
  assert.ok(tool?.risk === 'read');
  return tool.run(tool.input.parse({ course_id: 2, ...input }), ctx);
}

test('members are counted, and named only on request', async () => {
  const ctx = fakeContext(moodle);
  const counted = (await list({}, ctx)) as { items: Record<string, unknown>[] };
  assert.deepEqual(
    counted.items.map(({ name, member_count }) => [name, member_count]),
    [
      ['Red & blue', 2],
      ['Green', 0],
    ],
  );
  assert.ok(!ctx.reads.some(({ fn }) => fn === 'core_user_get_users_by_field'));

  const named = (await list({ include_members: true }, ctx)) as typeof counted;
  assert.deepEqual(named.items[0]?.members, [
    { id: 6, name: 'Ann' },
    { id: 9, name: undefined },
  ]);
});

test('a course without groups says so', async () => {
  const ctx = fakeContext({ ...moodle, core_group_get_course_groups: [] });
  assert.match(String((await list({}, ctx)).note), /no groups/);
});

test('a taken name is recognised although Moodle returns it escaped', async () => {
  const input = { course_id: 2, name: ' Red & blue ' };
  await assert.rejects(plan('moodle_create_group', input, fakeContext(moodle)), /\(id 3\)/);
});

test('only those who are not yet members are added', async () => {
  const add = (user_ids: number[]) =>
    plan('moodle_add_group_members', { group_id: 3, user_ids }, fakeContext(moodle));
  const some = await add([7]);
  assert.deepEqual(some.calls, [
    { fn: 'core_group_add_group_members', args: { members: [{ groupid: 3, userid: 7 }] } },
  ]);
  const none = await add([6]);
  assert.match(none.summary, /^Nothing to change/);
  assert.deepEqual(none.calls, []);
});

test('nobody is removed when one of the people is not a member', async () => {
  const input = { group_id: 3, user_ids: [6, 7] };
  await assert.rejects(plan('moodle_remove_group_members', input, fakeContext(moodle)), {
    message: 'Not in the group "Red & blue": Bob (id 7).',
  });
});
