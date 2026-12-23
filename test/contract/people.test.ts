import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { manifest } from './manifest.ts';
import { createCourse, toolsOf } from './reading-course.ts';
import { deleteCourse, transportOf } from './site.ts';

type Rows = Record<string, unknown>[];
type Tools = Awaited<ReturnType<typeof toolsOf>>;

const { teacher1, student1, student2 } = manifest.users;
const ids = (items: unknown): unknown[] => (items as Rows).map(({ id }) => id);

describe('people', () => {
  let courseId: number;
  let groupId: number;
  let asTeacher: Tools;
  let asStudent: Tools;
  let asManager: Tools;
  let asOutsider: Tools;

  before(async () => {
    [asTeacher, asStudent, asManager, asOutsider] = await Promise.all([
      toolsOf('teacher1'),
      toolsOf('student1'),
      toolsOf('manager1'),
      toolsOf('student3'),
    ]);
    courseId = await createCourse(`CT_people_${Date.now()}`);
    const teacher = transportOf('teacher1');
    const [group] = (await teacher.call('core_group_create_groups', {
      groups: [{ courseid: courseId, name: 'Readers', description: '' }],
    })) as { id: number }[];
    assert.ok(group);
    groupId = group.id;
    await teacher.call('core_group_add_group_members', {
      members: [{ groupid: groupId, userid: student1 }],
    });
  });

  after(async () => {
    if (courseId) await deleteCourse(courseId);
  });

  it('lists the participants without addresses', async () => {
    const { items } = await asTeacher.use('moodle_list_participants', { course_id: courseId });
    assert.deepEqual(new Set(ids(items)), new Set([teacher1, student1, student2]));
    assert.deepEqual(
      (items as Rows).find(({ id }) => id === student1),
      {
        id: student1,
        name: 'Student Example 1',
        roles: ['student'],
        groups: [{ id: groupId, name: 'Readers' }],
        last_visit: 'never',
      },
    );
    assert.ok(!JSON.stringify(items).includes('@'));
    const full = { course_id: courseId, detail: 'full' };
    const { items: detailed } = await asTeacher.use('moodle_list_participants', full);
    assert.ok(JSON.stringify(detailed).includes('student1@example.com'));
  });

  it('filters by role, group and status', async () => {
    const list = async (filter: Record<string, unknown>) =>
      ids(
        (await asTeacher.use('moodle_list_participants', { course_id: courseId, ...filter })).items,
      );
    assert.deepEqual(await list({ role: 'student' }), [student1, student2]);
    assert.deepEqual(await list({ group_id: groupId }), [student1]);
    assert.deepEqual(await list({ status: 'suspended' }), []);
    assert.equal((await list({ status: 'active' })).length, 3);
  });

  it('refuses the list to someone outside the course, and enrolment states to a student', async () => {
    const course = { course_id: courseId };
    assert.ok(await asOutsider.refusal('moodle_list_participants', course));
    assert.ok(
      await asStudent.refusal('moodle_list_participants', { ...course, status: 'suspended' }),
    );
  });

  it('finds people in a course by part of the full name', async () => {
    const query = { query: 'student ex', course_id: courseId };
    const { items } = await asTeacher.use('moodle_find_users', query);
    assert.deepEqual(ids(items), [student1, student2]);
  });

  it('finds people on the site by name in either order, username, address and id', async () => {
    const queries = ['Student Example 2', 'example 2 stud', 'student2', 'student2@example.com'];
    for (const query of [...queries, String(student2)]) {
      const { items } = await asManager.use('moodle_find_users', { query });
      assert.ok(ids(items).includes(student2), query);
      assert.ok(!ids(items).includes(student1), query);
    }
  });

  it('never answers a query that matches nobody with everybody', async () => {
    for (const query of ['%', 'No Such Person', 'zzzz@nowhere.example']) {
      const result = await asManager.use('moodle_find_users', { query });
      assert.deepEqual(result.items, [], query);
      assert.match(String(result.note), /Nobody you can see/);
    }
  });
});
