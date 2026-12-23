import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { toolset } from '../../src/tools/toolsets/editing.ts';
import { createActivity, createCourse } from './assessment-course.ts';
import { personasOf } from './personas.ts';
import { deleteCourse, moodle } from './site.ts';

const { invoke, refusal, use } = personasOf(toolset);

interface Section {
  id: number;
  section: number;
  visible: number;
  modules: { id: number; name: string; visible: number }[];
}

let courseId = 0;

before(async () => {
  courseId = await createCourse('editing');
  await use('teacher1', 'moodle_add_section', { course_id: courseId });
});

after(() => deleteCourse(courseId));

const sections = (): Promise<Section[]> =>
  moodle('teacher1', 'core_course_get_contents', { courseid: courseId });

const activity = async (cmid: number) =>
  (await sections()).flatMap(({ modules }) => modules).find(({ id }) => id === cmid);

const newPage = async (name: string): Promise<number> =>
  (await createActivity(courseId, 'page', name, { page: '<p>Text</p>' })).cmid;

test('a teacher hides and shows several activities at once', async () => {
  const cmids = [await newPage('One'), await newPage('Two')];
  const hidden = await use('teacher1', 'moodle_set_activity_visibility', { cmids, visible: false });
  assert.deepEqual(hidden, {
    activities: [
      { cmid: cmids[0], name: 'One', students: 'cannot see it' },
      { cmid: cmids[1], name: 'Two', students: 'cannot see it' },
    ],
  });
  assert.equal((await activity(cmids[0] ?? 0))?.visible, 0);
  await use('teacher1', 'moodle_set_activity_visibility', { cmids, visible: true });
  assert.equal((await activity(cmids[1] ?? 0))?.visible, 1);
});

test('showing an activity of a hidden section says that students need a link', async () => {
  const { cmid } = await moodle<{ cmid: number }>('teacher1', 'local_mcpbridge_create_activity', {
    courseid: courseId,
    sectionnum: 1,
    modname: 'label',
    name: 'Inside',
    intro: 'Inside',
  });
  const section = (await sections()).find((each) => each.section === 1);
  await moodle('teacher1', 'core_courseformat_update_course', {
    action: 'section_hide',
    courseid: courseId,
    ids: [section?.id],
  });
  const { activities } = await use<{ activities: { students: string }[] }>(
    'teacher1',
    'moodle_set_activity_visibility',
    { cmids: [cmid], visible: true },
  );
  assert.equal(activities[0]?.students, 'need a link');
});

test('a copy sits after the original with the same visibility', async () => {
  const cmid = await newPage('Tom & Jerry');
  await use('teacher1', 'moodle_set_activity_visibility', { cmids: [cmid], visible: false });
  const copy = await use<{ cmid: number; name: string; visible: boolean }>(
    'teacher1',
    'moodle_duplicate_activity',
    { cmid },
  );
  assert.equal(copy.name, 'Tom & Jerry (copy)');
  assert.equal(copy.visible, false);
  const order = (await sections())[0]?.modules.map(({ id }) => id) ?? [];
  assert.equal(order.indexOf(copy.cmid), order.indexOf(cmid) + 1);
});

test('renaming stores the name as given', async () => {
  const cmid = await newPage('Old');
  const renamed = await use('teacher1', 'moodle_rename_activity', { cmid, name: 'Q & A' });
  assert.deepEqual(renamed, { cmid, name: 'Q & A' });
  assert.equal((await activity(cmid))?.name, 'Q &amp; A');
});

test('a section is added after another one or at the end', async () => {
  const before = await sections();
  const last = Math.max(...before.map(({ section }) => section));
  const add = (input: object) =>
    use<{ section: number }>('teacher1', 'moodle_add_section', { course_id: courseId, ...input });
  assert.equal((await add({ after_section: 1 })).section, 2);
  assert.equal((await add({})).section, last + 2);

  const known = new Set(before.map(({ id }) => id));
  const added = (await sections()).filter(({ id }) => !known.has(id));
  assert.deepEqual(
    added.map(({ section }) => section),
    [2, last + 2],
  );
  assert.match(
    await refusal('teacher1', 'moodle_add_section', { course_id: courseId, after_section: 90 }),
    /no section number 90.*sections are: 0 "General"/,
  );
});

test('deleting asks first and names what is lost', async () => {
  const cmid = await newPage('Doomed');
  const asked = await invoke('teacher1', 'moodle_delete_activity', { cmid });
  assert.ok(asked.kind === 'confirm');
  assert.match(asked.message, /Delete the page "Doomed" in the course "Contract test of editing"/);
  assert.ok(await activity(cmid));
  await use('teacher1', 'moodle_delete_activity', { cmid });
  assert.equal(await activity(cmid), undefined);
});

test('deleting a subsection names the activities inside it', async () => {
  await moodle('teacher1', 'core_courseformat_create_module', {
    courseid: courseId,
    modname: 'subsection',
    targetsectionnum: 0,
  });
  const outline = await sections();
  const cmid = outline[0]?.modules.at(-1)?.id;
  const inner = outline.at(-1);
  assert.ok(inner);
  await moodle('teacher1', 'local_mcpbridge_create_activity', {
    courseid: courseId,
    sectionnum: inner.section,
    modname: 'label',
    name: 'Nested',
    intro: 'Nested',
  });
  const asked = await invoke('teacher1', 'moodle_delete_activity', { cmid });
  assert.ok(asked.kind === 'confirm');
  assert.match(asked.message, /everything inside it.*text area "Nested"/);
});

for (const persona of ['student1', 'tutor1'] as const) {
  test(`${persona} may not edit`, async () => {
    const cmid = await newPage('Mine');
    const attempts: [string, object][] = [
      ['moodle_set_activity_visibility', { cmids: [cmid], visible: false }],
      ['moodle_duplicate_activity', { cmid }],
      ['moodle_rename_activity', { cmid, name: 'Theirs' }],
      ['moodle_add_section', { course_id: courseId }],
      ['moodle_delete_activity', { cmid }],
    ];
    const count = (await sections()).length;
    for (const [tool, input] of attempts) {
      assert.match(await refusal(persona, tool, input), /permission/i, tool);
    }
    const page = await activity(cmid);
    assert.deepEqual([page?.name, page?.visible], ['Mine', 1]);
    assert.equal((await sections()).length, count);
  });
}
