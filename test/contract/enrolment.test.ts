import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import {
  createTestCourse,
  deleteCourses,
  refusal,
  rolesIn,
  unique,
  use,
} from './administration.ts';
import { manifest } from './manifest.ts';
import { enrol } from './site.ts';

interface Participant {
  id: number;
  name: string;
  roles: string[];
}

const { student1 = 0, student2 = 0, student3 = 0 } = manifest.users;
const ENROL = 'moodle_enrol_user';
const UNENROL = 'moodle_unenrol_user';
const shortname = unique('enrolment');
let courseId = 0;

before(async () => {
  courseId = await createTestCourse(shortname);
  await enrol(courseId, { teacher1: 'editingteacher', tutor1: 'teacher', student1: 'student' });
});

after(() => deleteCourses([courseId]));

test('a teacher enrols several people, and the question names them', async () => {
  const { question, data } = await use<{ course: unknown; enrolled: Participant[] }>({
    persona: 'teacher1',
    tool: ENROL,
    input: {
      course_id: courseId,
      user_ids: [student1, student2],
      ends: '2030-01-01T00:00:00Z',
    },
  });
  assert.match(question, new RegExp(`"Test & ${shortname}" as Student \\(student\\)`));
  assert.match(question, /Student Example 2/);
  assert.match(question, /ends 2030-01-01T00:00:00.000Z/);
  assert.match(question, /Already enrolled: Student Example 1 \(id \d+, student\)/);
  assert.deepEqual(data, {
    course: { id: courseId, name: `Test & ${shortname}` },
    enrolled: [
      { id: student1, name: 'Student Example 1', roles: ['student'] },
      { id: student2, name: 'Student Example 2', roles: ['student'] },
    ],
  });
});

test('without the plugin a role is found on a participant, and an unknown one is refused', async () => {
  const deny = ['local_mcpbridge_list_roles'];
  const enrolAs = (role: string) => ({
    persona: 'teacher1' as const,
    tool: ENROL,
    deny,
    input: { course_id: courseId, user_ids: [student3], role },
  });
  assert.match(await refusal(enrolAs('manager')), /role "manager" is unknown.*"roles" setting/);
  await use(enrolAs('student'));
  assert.deepEqual((await rolesIn(courseId))[student3], ['student']);
});

test('a role the teacher may not give is refused, and so is a misspelt one', async () => {
  const enrolAs = (role: string) =>
    refusal({
      persona: 'teacher1',
      tool: ENROL,
      input: { course_id: courseId, user_ids: [student1], role },
    });
  assert.match(await enrolAs('manager'), /may not give the role "manager"/);
  assert.match(
    await enrolAs('techer'),
    /no role with the short name "techer".*teacher \(Non-editing teacher\)/,
  );
});

test('students and tutors can neither enrol nor unenrol', async () => {
  const input = { course_id: courseId, user_ids: [student1] };
  for (const persona of ['student1', 'tutor1'] as const) {
    assert.match(await refusal({ persona, tool: ENROL, input }), /permission/);
    assert.match(await refusal({ persona, tool: UNENROL, input }), /permission/);
  }
  assert.deepEqual((await rolesIn(courseId))[student1], ['student']);
});

test('lists the courses of a person, and of oneself by default', async () => {
  const list = async (persona: 'teacher1' | 'student1', input: Record<string, unknown>) => {
    const { data } = await use<{ user: unknown; items: { id: number; name: string }[] }>({
      persona,
      tool: 'moodle_list_user_courses',
      input,
    });
    return { user: data.user, name: data.items.find(({ id }) => id === courseId)?.name };
  };
  const expected = {
    user: { id: student1, name: 'Student Example 1' },
    name: `Test & ${shortname}`,
  };
  assert.deepEqual(await list('teacher1', { user_id: student1 }), expected);
  assert.deepEqual(await list('student1', {}), expected);
});

test('unenrolling removes a person and refuses someone who is not enrolled', async () => {
  await enrol(courseId, { student2: 'student' });
  const call = {
    persona: 'teacher1',
    tool: UNENROL,
    input: { course_id: courseId, user_ids: [student2] },
  } as const;
  const { question, data } = await use<{ removed: { id: number }[]; still_enrolled?: unknown }>(
    call,
  );
  assert.match(question, /Student Example 2 \(id \d+, student\).*grades leave the gradebook/);
  assert.deepEqual(
    data.removed.map(({ id }) => id),
    [student2],
  );
  assert.equal(data.still_enrolled, undefined);
  assert.equal((await rolesIn(courseId))[student2], undefined);
  assert.match(await refusal(call), /Not enrolled in/);
});
