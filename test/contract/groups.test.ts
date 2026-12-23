import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import {
  asAdmin,
  createTestCourse,
  deleteCourses,
  refusal,
  unique,
  use,
} from './administration.ts';
import { manifest } from './manifest.ts';
import { enrol } from './site.ts';

interface Group {
  id: number;
  name: string;
}

const { student1 = 0, student2 = 0, student3 = 0 } = manifest.users;
let courseId = 0;

before(async () => {
  courseId = await createTestCourse(unique('groups'));
  await enrol(courseId, {
    teacher1: 'editingteacher',
    tutor1: 'teacher',
    student1: 'student',
    student2: 'student',
  });
});

after(() => deleteCourses([courseId]));

async function createGroup(name: string): Promise<Group> {
  const { data } = await use<{ group: Group }>({
    persona: 'teacher1',
    tool: 'moodle_create_group',
    input: { course_id: courseId, name, description: 'Meets on <Friday>' },
  });
  return data.group;
}

async function membersOf(groupId: number): Promise<number[]> {
  const [group] = await asAdmin<{ userids: number[] }[]>('core_group_get_group_members', {
    groupids: [groupId],
  });
  return group?.userids ?? [];
}

test('a teacher creates a group, fills it, lists it and takes someone out', async () => {
  const group = await createGroup('Red & blue');
  const change = (tool: string, user_ids: number[]) =>
    use({ persona: 'teacher1', tool, input: { group_id: group.id, user_ids } });

  const { question } = await change('moodle_add_group_members', [student1]);
  assert.match(question, /Add to the group "Red & blue" of the course "Test & .*Student Example 1/);

  const second = await change('moodle_add_group_members', [student1, student2]);
  assert.match(
    second.question,
    /: Student Example 2 \(id \d+\)\. Already members: Student Example 1 \(/,
  );
  assert.deepEqual(await membersOf(group.id), [student1, student2]);

  const { data } = await use<{ items: unknown[] }>({
    persona: 'teacher1',
    tool: 'moodle_list_groups',
    input: { course_id: courseId, include_members: true },
  });
  assert.deepEqual(data.items, [
    {
      ...group,
      description: 'Meets on <Friday>',
      member_count: 2,
      members: [
        { id: student1, name: 'Student Example 1' },
        { id: student2, name: 'Student Example 2' },
      ],
    },
  ]);

  await change('moodle_remove_group_members', [student1]);
  assert.deepEqual(await membersOf(group.id), [student2]);
});

test('refusals that Moodle itself does not explain are explained', async () => {
  const { id } = await createGroup('Twin & twin');
  const refused = (tool: string, input: Record<string, unknown>) =>
    refusal({ persona: 'teacher1', tool, input });
  assert.match(
    await refused('moodle_create_group', { course_id: courseId, name: 'Twin & twin' }),
    new RegExp(`already has a group "Twin & twin" \\(id ${id}\\)`),
  );
  assert.match(
    await refused('moodle_add_group_members', { group_id: id, user_ids: [student3] }),
    /Not enrolled.*moodle_enrol_user/,
  );
  assert.match(
    await refused('moodle_remove_group_members', { group_id: id, user_ids: [student1] }),
    /Not in the group "Twin & twin": Student Example 1/,
  );
});

test('students and tutors can change no group', async () => {
  const { id } = await createGroup('Closed');
  const members = { group_id: id, user_ids: [student1] };
  for (const persona of ['student1', 'tutor1'] as const) {
    const refused = (tool: string, input: Record<string, unknown>) =>
      refusal({ persona, tool, input });
    const group = { course_id: courseId, name: 'Mine' };
    assert.match(await refused('moodle_create_group', group), /permission/);
    assert.match(await refused('moodle_add_group_members', members), /permission/);
    assert.match(await refused('moodle_remove_group_members', members), /permission/);
  }
  assert.deepEqual(await membersOf(id), []);
});
