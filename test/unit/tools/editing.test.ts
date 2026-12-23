import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toolset } from '../../../src/tools/toolsets/editing.ts';
import type { ToolContext } from '../../../src/tools/types.ts';
import { fakeContext, NO_PLAN } from '../../support/fakes.ts';

function toolNamed(name: string) {
  const tool = toolset.tools.find((each) => each.name === name);
  assert.ok(tool && tool.risk !== 'read');
  return tool;
}

const plan = (name: string, input: object, ctx: ToolContext) => {
  const tool = toolNamed(name);
  return tool.plan(tool.input.parse(input), ctx);
};

const report = async (name: string, updates: object[], input: Record<string, unknown>) => {
  const tool = toolNamed(name);
  const ctx = fakeContext({});
  return tool.output.parse(await tool.report([JSON.stringify(updates)], input, ctx, NO_PLAN));
};

const section = (number: number, over = {}) => ({
  id: 100 + number,
  section: number,
  name: `Week ${number}`,
  visible: 1,
  component: null,
  itemid: null,
  modules: [],
  ...over,
});

const course = (modname = 'quiz') =>
  fakeContext({
    core_course_get_course_module: {
      cm: { id: 30, course: 9, instance: 2, modname, name: 'A &amp; B' },
    },
    core_course_get_courses_by_field: { courses: [{ fullname: 'Physics' }] },
    core_course_get_contents: [
      section(0, { modules: [{ id: 30, name: 'A &amp; B', modname }] }),
      section(1, { visible: 0, modules: [{ id: 31, name: 'Slides', modname: 'page' }] }),
      section(2, {
        component: 'mod_subsection',
        itemid: 2,
        modules: [{ id: 32, name: 'Inner', modname: 'assign' }],
      }),
    ],
  });

test('showing activities warns about hidden sections', async () => {
  const { summary, calls } = await plan(
    'moodle_set_activity_visibility',
    { cmids: [30, 31], visible: true },
    course(),
  );
  assert.equal(
    summary,
    'Show to students, in the course "Physics": quiz "A & B", page "Slides" (only by link: its section "Week 1" is hidden).',
  );
  assert.deepEqual(calls, [
    {
      fn: 'core_courseformat_update_course',
      args: { action: 'cm_show', courseid: 9, ids: [30, 31] },
    },
  ]);
});

test('activities of another course are refused before anything changes', async () => {
  const input = { cmids: [30, 77, 78], visible: false };
  await assert.rejects(
    plan('moodle_set_activity_visibility', input, course()),
    /"Physics" has no activity with cmid 77, 78/,
  );
});

test('the report says what students see now', async () => {
  const cm = (id: number, visible: boolean, stealth: boolean) => ({
    name: 'cm',
    action: 'put',
    fields: { id: String(id), name: 'A &amp; B', visible, stealth, sectionnumber: 1 },
  });
  const updates = [
    cm(30, true, false),
    cm(31, true, true),
    cm(32, false, false),
    { name: 'section', action: 'put', fields: { id: '101' } },
  ];
  const result = await report('moodle_set_activity_visibility', updates, { cmids: [30, 31, 32] });
  assert.deepEqual(result.activities, [
    { cmid: 30, name: 'A & B', students: 'see it' },
    { cmid: 31, name: 'A & B', students: 'need a link' },
    { cmid: 32, name: 'A & B', students: 'cannot see it' },
  ]);
});

test('a copy that Moodle does not name is an error, not a guess', async () => {
  await assert.rejects(report('moodle_duplicate_activity', [], { cmid: 30 }), /which activity/);
});

test('the new section is the one with the highest id, wherever it is', async () => {
  const put = (id: string, number: number) => ({
    name: 'section',
    action: 'put',
    fields: { id, number, title: 'New section', sectionurl: `https://moodle.example/${id}` },
  });
  const updates = [put('99', 0), put('101', 1), put('100', 2)];
  assert.deepEqual(await report('moodle_add_section', updates, { course_id: 9 }), {
    section: 1,
    name: 'New section',
    url: 'https://moodle.example/101',
  });
});

test('a section cannot be added after the inside of a subsection', async () => {
  const add = (after: number) =>
    plan('moodle_add_section', { course_id: 9, after_section: after }, course());
  assert.deepEqual((await add(1)).calls, [
    {
      fn: 'core_courseformat_update_course',
      args: { action: 'section_add', courseid: 9, targetsectionid: 101 },
    },
  ]);
  await assert.rejects(add(2), /no section number 2/);
});

test('deleting names the activity, and what a subsection takes along', async () => {
  const quiz = await plan('moodle_delete_activity', { cmid: 30 }, course());
  assert.match(quiz.summary, /^Delete the quiz "A & B" in the course "Physics", with all student/);
  const subsection = await plan('moodle_delete_activity', { cmid: 30 }, course('subsection'));
  assert.match(subsection.summary, /everything inside it.*: assignment "Inner"\./);
});

test('a new name must fit where Moodle stores it, and lose nothing', () => {
  const rename = (name: string) => plan('moodle_rename_activity', { cmid: 30, name }, course());
  assert.throws(() => rename('x'.repeat(1334)), /1333/);
  assert.throws(() => rename('Slopes <5'), /Names cannot contain/);
});
