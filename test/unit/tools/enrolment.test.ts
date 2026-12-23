import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toolset } from '../../../src/tools/toolsets/enrolment.ts';
import type { CuratedTool, ToolContext } from '../../../src/tools/types.ts';
import { fakeContext, NO_PLAN } from '../../support/fakes.ts';

const ann = { id: 6, fullname: 'Ann', roles: [{ roleid: 55, shortname: 'student' }] };
const everyone = [ann, { id: 7, fullname: 'Bob' }];

const moodle = {
  core_course_get_courses_by_field: { courses: [{ id: 2, fullname: 'R&amp;D' }] },
  core_enrol_get_enrolled_users: [ann],
  core_user_get_users_by_field: ({ values }: { values: string[] }) =>
    everyone.filter(({ id }) => values.includes(String(id))),
};

const roles = [
  { id: 33, shortname: 'editingteacher', name: 'Teacher', assignable: false },
  { id: 44, shortname: 'teacher', name: 'Non-editing teacher', assignable: true },
];

function find(name: string): CuratedTool {
  const tool = toolset.tools.find((each) => each.name === name);
  assert.ok(tool);
  return tool;
}

function plan(name: string, input: Record<string, unknown>, ctx: ToolContext) {
  const tool = find(name);
  assert.ok(tool.risk !== 'read');
  return tool.plan(tool.input.parse({ course_id: 2, ...input }), ctx);
}

const enrol = (input: Record<string, unknown>, ctx: ToolContext) =>
  plan('moodle_enrol_user', input, ctx);

const roleIdIn = (calls: unknown[]) => /"roleid":(\d+)/.exec(JSON.stringify(calls))?.[1];

test('the plugin decides which role a short name means and whether it may be given', async () => {
  const ctx = fakeContext(
    { ...moodle, local_mcpbridge_list_roles: roles },
    { roles: { teacher: 1 } },
  );
  const { summary, calls } = await enrol({ user_ids: [7, 7], role: 'teacher' }, ctx);
  assert.match(
    summary,
    /^Enrol in the course "R&D" as Non-editing teacher \(teacher\): Bob \(id 7\)\./,
  );
  assert.deepEqual(calls, [
    {
      fn: 'enrol_manual_enrol_users',
      args: {
        enrolments: [
          { roleid: 44, userid: 7, courseid: 2, timestart: undefined, timeend: undefined },
        ],
      },
    },
  ]);
  await assert.rejects(enrol({ user_ids: [7], role: 'editingteacher' }, ctx), {
    kind: 'permission',
    hint: 'Roles you may give here: teacher (Non-editing teacher).',
  });
});

test('without the plugin the setting beats what participants show', async () => {
  const seen = await enrol({ user_ids: [7] }, fakeContext(moodle));
  assert.equal(roleIdIn(seen.calls), '55');
  const set = await enrol({ user_ids: [7] }, fakeContext(moodle, { roles: { student: 5 } }));
  assert.equal(roleIdIn(set.calls), '5');
});

test('a role nobody knows is refused, also when it is a property of every object', async () => {
  for (const role of ['editingteacher', 'constructor']) {
    await assert.rejects(enrol({ user_ids: [7], role }, fakeContext(moodle)), {
      kind: 'invalid_arguments',
      message: `The id of the role "${role}" is unknown. Known roles: student.`,
      hint: /"roles" setting.*local_mcpbridge.*Do not guess/,
    });
  }
});

test('the plan says what happens to someone already enrolled and admits unknown names', async () => {
  const { summary } = await enrol({ user_ids: [6, 99] }, fakeContext(moodle));
  assert.match(summary, /Ann \(id 6\), user 99 \(name not visible to you\)/);
  assert.match(summary, /Already enrolled: Ann \(id 6, student\)\..*any suspension is lifted/);
});

test('an enrolment cannot end before it starts', async () => {
  const dates = { starts: '2030-01-02T00:00:00Z', ends: '2030-01-01T00:00:00Z' };
  await assert.rejects(enrol({ user_ids: [7], ...dates }, fakeContext(moodle)), /later than/);
});

test('unenrolling is refused as a whole when somebody is not enrolled', async () => {
  await assert.rejects(plan('moodle_unenrol_user', { user_ids: [6, 7] }, fakeContext(moodle)), {
    message: 'Not enrolled in "R&D": Bob (id 7).',
  });
});

test('unenrolling reports who stayed', async () => {
  const tool = find('moodle_unenrol_user');
  assert.ok(tool.risk !== 'read');
  const input = { course_id: 2, user_ids: [6, 7] };
  const result = await tool.report([null], input, fakeContext(moodle), NO_PLAN);
  assert.partialDeepStrictEqual(result, {
    removed: [{ id: 7, name: 'Bob' }],
    still_enrolled: [{ id: 6, name: 'Ann', roles: ['student'] }],
  });
  assert.match(String(result.note), /not manual/);
});

test('namesakes can be told apart in what a person approves', async () => {
  const twins = [6, 7].map((id) => ({ id, fullname: 'Maria Silva' }));
  const ctx = fakeContext({ ...moodle, core_user_get_users_by_field: twins });
  const { summary } = await enrol({ user_ids: [6, 7] }, ctx);
  assert.match(summary, /Maria Silva \(id 6\), Maria Silva \(id 7\)/);
});

test('the courses of a person come with what Moodle leaves out', async () => {
  const tool = find('moodle_list_user_courses');
  assert.ok(tool.risk === 'read');
  const courses = [{ id: 2, fullname: 'A', shortname: 'a' }];
  const ctx = fakeContext({ ...moodle, core_enrol_get_users_courses: courses });
  const result = await tool.run({ user_id: 6 }, ctx);
  assert.match(String(result.note), /leaves out enrolments that are suspended.*hidden courses/);
  assert.equal(result.total, undefined);

  const nobody = fakeContext({ ...moodle, core_enrol_get_users_courses: [] });
  await assert.rejects(tool.run({ user_id: 999 }, nobody), /no user 999 that you can see/);
});

test('an empty course list explains itself', async () => {
  const tool = find('moodle_list_user_courses');
  assert.ok(tool.risk === 'read');
  const ctx = fakeContext({ ...moodle, core_enrol_get_users_courses: [] });
  assert.match(String((await tool.run({ user_id: 6 }, ctx)).note), /that you can see/);
});
