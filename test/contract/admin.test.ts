import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import {
  asAdmin,
  createCohort,
  createTestCourse,
  deleteCourses,
  refusal,
  rolesIn,
  unique,
  use,
} from './administration.ts';
import { manifest } from './manifest.ts';
import { enrol } from './site.ts';

const { student1 = 0, student2 = 0 } = manifest.users;

async function settingsOf(id: number): Promise<Record<string, unknown>> {
  const { courses } = await asAdmin<{ courses: Record<string, unknown>[] }>(
    'core_course_get_courses_by_field',
    { field: 'id', value: String(id) },
  );
  assert.ok(courses[0]);
  return courses[0];
}

describe('courses', () => {
  const shortname = unique('admin');
  const created: number[] = [];
  let courseId = 0;

  before(async () => {
    courseId = await createTestCourse(shortname);
    created.push(courseId);
    await enrol(courseId, { teacher1: 'editingteacher', student1: 'student' });
  });

  after(() => deleteCourses(created));

  test('a manager creates a course in a category found by name', async () => {
    const { data: categories } = await use<{ items: { id: number; path: string }[] }>({
      persona: 'manager1',
      tool: 'moodle_list_categories',
      input: { query: 'category 1' },
    });
    const category = categories.items.find(({ path }) => path === 'Category 1');
    assert.ok(category);

    const { question, data } = await use<{ course: { id: number; url: string } }>({
      persona: 'manager1',
      tool: 'moodle_create_course',
      input: {
        full_name: 'Test & create',
        short_name: `${shortname}_new`,
        category_id: category.id,
        summary: 'One\n\nTwo & three',
        starts: '2030-01-01T00:00:00Z',
        ends: '2030-06-01T00:00:00Z',
        sections: 3,
        visible: false,
      },
    });
    created.push(data.course.id);
    assert.match(question, /"Test & create".*"Category 1", hidden from students/);
    assert.equal(data.course.url, `${manifest.url}/course/view.php?id=${data.course.id}`);
    const { visible, startdate, enddate, summary, categoryid } = await settingsOf(data.course.id);
    assert.deepEqual(
      { visible, startdate, enddate, summary, categoryid },
      {
        visible: 0,
        startdate: 1_893_456_000,
        enddate: 1_906_502_400,
        summary: '<p>One</p><p>Two &amp; three</p>',
        categoryid: category.id,
      },
    );
    const sections = await asAdmin<unknown[]>('core_course_get_contents', {
      courseid: data.course.id,
    });
    assert.equal(sections.length, 4);
  });

  test('a teacher changes only what is named and sees old and new values', async () => {
    const earlier = await settingsOf(courseId);
    const { question } = await use({
      persona: 'teacher1',
      tool: 'moodle_update_course',
      input: { course_id: courseId, visible: false, summary: 'New', ends: null },
    });
    assert.match(question, /summary from \(empty\) to "New"/);
    assert.match(question, /end from 20\S+ to none/);
    assert.match(question, /visibility from visible to students to hidden from students/);
    const later = await settingsOf(courseId);
    const unchanged = ['fullname', 'shortname', 'startdate', 'categoryid', 'format'];
    for (const field of unchanged) assert.equal(later[field], earlier[field], field);
    assert.deepEqual([later.visible, later.enddate, later.summary], [0, 0, '<p>New</p>']);
  });

  test('the end date can be moved on its own', async () => {
    const { startdate } = await settingsOf(courseId);
    await use({
      persona: 'teacher1',
      tool: 'moodle_update_course',
      input: { course_id: courseId, ends: '2035-01-01T00:00:00Z' },
    });
    const later = await settingsOf(courseId);
    assert.deepEqual([later.startdate, later.enddate], [startdate, 2_051_222_400]);
  });

  test('a copy has no people in it unless asked', async () => {
    const copy = async (suffix: string, include_user_data?: boolean) => {
      const { question, data } = await use<{ course: { id: number } }>({
        persona: 'manager1',
        tool: 'moodle_duplicate_course',
        input: {
          course_id: courseId,
          full_name: `Copy ${suffix}`,
          short_name: `${shortname}_${suffix}`,
          include_user_data,
        },
      });
      created.push(data.course.id);
      return { question, id: data.course.id };
    };
    const empty = await copy('empty');
    assert.match(empty.question, /No user data is included/);
    assert.deepEqual(await rolesIn(empty.id), {});

    const full = await copy('full', true);
    assert.match(full.question, /User data IS included/);
    assert.deepEqual((await rolesIn(full.id))[student1], ['student']);
  });

  test('a student can change, create and copy no course', async () => {
    await asAdmin('core_course_update_courses', { courses: [{ id: courseId, visible: 1 }] });
    const refused = (tool: string, input: Record<string, unknown>) =>
      refusal({ persona: 'student1', tool, input });
    const names = { full_name: 'Mine', short_name: `${shortname}_student` };
    assert.match(
      await refused('moodle_update_course', { course_id: courseId, full_name: 'Mine' }),
      /permission/,
    );
    assert.match(await refused('moodle_create_course', { ...names, category_id: 1 }), /permission/);
    assert.match(
      await refused('moodle_duplicate_course', { ...names, course_id: courseId }),
      /permission/,
    );
    assert.notEqual((await settingsOf(courseId)).fullname, 'Mine');
  });
});

describe('users', () => {
  const username = unique('admin').toLowerCase();
  const newUser = {
    username,
    first_name: 'Ada',
    last_name: 'Contract',
    email: `${username}@example.com`,
  };
  let userId = 0;

  after(async () => {
    if (userId) await asAdmin('core_user_delete_users', { userids: [userId] });
  });

  test('a manager creates an account, corrects it and suspends it', async () => {
    const created = await use<{ user: { id: number } }>({
      persona: 'manager1',
      tool: 'moodle_create_user',
      input: newUser,
    });
    userId = created.data.user.id;
    assert.match(created.question, /sends an email with a new password to/);
    assert.doesNotMatch(JSON.stringify(created.data), /password":/);

    const { question, data } = await use<{ user: unknown }>({
      persona: 'manager1',
      tool: 'moodle_update_user',
      input: { user_id: userId, first_name: 'Augusta', city: 'London', suspended: true },
    });
    assert.match(question, /first name from "Ada" to "Augusta"/);
    assert.match(question, /suspended from no to yes/);
    assert.deepEqual(data.user, {
      id: userId,
      name: 'Augusta Contract',
      username,
      suspended: true,
    });
    const [stored] = await asAdmin<Record<string, unknown>[]>('core_user_get_users_by_field', {
      field: 'id',
      values: [String(userId)],
    });
    assert.deepEqual([stored?.lastname, stored?.email], ['Contract', newUser.email]);
  });

  test('a taken username is explained', async () => {
    const input = { ...newUser, username: 'student1' };
    assert.match(
      await refusal({ persona: 'manager1', tool: 'moodle_create_user', input }),
      /username "student1" belongs to Student Example 1/,
    );
  });

  test('a teacher can neither create nor change accounts', async () => {
    const other = { ...newUser, username: `${username}_2`, email: `${username}_2@example.com` };
    assert.match(
      await refusal({ persona: 'teacher1', tool: 'moodle_create_user', input: other }),
      /permission/,
    );
    const change = { user_id: manifest.users.teacher1, city: 'Nowhere' };
    assert.match(
      await refusal({ persona: 'teacher1', tool: 'moodle_update_user', input: change }),
      /permission/,
    );
  });
});

describe('cohorts', () => {
  const name = `${unique('admin')} & co`;
  let cohortId = 0;

  before(async () => {
    cohortId = await createCohort(name);
  });

  after(() => asAdmin('core_cohort_delete_cohorts', { cohortids: [cohortId] }));

  const change = (tool: string, user_ids: number[]) => ({
    tool,
    input: { cohort_id: cohortId, user_ids },
  });

  async function membersOf(): Promise<number[]> {
    const [cohort] = await asAdmin<{ userids: number[] }[]>('core_cohort_get_cohort_members', {
      cohortids: [cohortId],
    });
    return cohort?.userids ?? [];
  }

  test('a manager fills a cohort, lists it and takes someone out', async () => {
    const add = 'moodle_add_cohort_members';
    await use({ persona: 'manager1', ...change(add, [student1]) });
    const { question } = await use({ persona: 'manager1', ...change(add, [student1, student2]) });
    assert.match(
      question,
      /: Student Example 2 \(id \d+\)\. .*Already members: Student Example 1 \(/,
    );

    const { data } = await use<{ items: unknown[] }>({
      persona: 'manager1',
      tool: 'moodle_list_cohorts',
      input: { query: name, include_members: true },
    });
    assert.deepEqual(data.items, [
      {
        id: cohortId,
        name,
        member_count: 2,
        members: [
          { id: student1, name: 'Student Example 1' },
          { id: student2, name: 'Student Example 2' },
        ],
      },
    ]);

    const remove = 'moodle_remove_cohort_members';
    await use({ persona: 'manager1', ...change(remove, [student1]) });
    assert.deepEqual(await membersOf(), [student2]);
    assert.match(
      await refusal({ persona: 'manager1', ...change(remove, [student1]) }),
      /Not in the cohort/,
    );
  });

  test('a teacher can change no cohort', async () => {
    const before = await membersOf();
    for (const tool of ['moodle_add_cohort_members', 'moodle_remove_cohort_members']) {
      assert.match(
        await refusal({ persona: 'teacher1', ...change(tool, [student2]) }),
        /permission/,
      );
    }
    assert.deepEqual(await membersOf(), before);
  });
});
