import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { toolset } from '../../src/tools/toolsets/progress.ts';
import { createActivity, createCourse } from './assessment-course.ts';
import type { Activity } from './assessment-course.ts';
import { manifest } from './manifest.ts';
import { personasOf } from './personas.ts';
import { deleteCourse, moodle } from './site.ts';

interface Deadlines {
  items: { title: string; time: string; to_do?: string; cmid?: number; course?: { id: number } }[];
}

interface Grades {
  showing: string;
  user?: { id: number; name: string };
  course_total?: { grade?: string; max?: number };
  items: {
    course?: { id: number; name: string };
    name?: string;
    cmid?: number;
    status?: string;
    grade?: string;
    feedback?: string;
    user?: { id: number; name: string };
    grades?: { name: string; grade: string }[];
    without_grade?: string[];
  }[];
}

interface Progress {
  showing: string;
  completed?: number;
  items: {
    cmid?: number;
    state?: string;
    still_to_do?: string[];
    marked_by_hand?: boolean;
    user?: { id: number };
    completed?: number;
    tracked?: number;
    incomplete?: string[];
  }[];
}

const { use, refusal, question } = personasOf(toolset);
const { student1 = 0, student2 = 0 } = manifest.users;
const DAY = 86_400;
const inDays = (days: number) => Math.floor(Date.now() / 1000) + days * DAY;

it('shows a tutor only their own group, even in a gradebook nobody has opened', async (t) => {
  const course = await createCourse('progress');
  t.after(() => deleteCourse(course));
  await moodle('admin', 'core_course_update_courses', {
    courses: [{ id: course, groupmode: 1, groupmodeforce: 1 }],
  });
  const [group] = await moodle<{ id: number }[]>('teacher1', 'core_group_create_groups', {
    groups: [{ courseid: course, name: 'CT group', description: '' }],
  });
  assert.ok(group);
  await moodle('teacher1', 'core_group_add_group_members', {
    members: [manifest.users.tutor1, student1].map((userid) => ({ groupid: group.id, userid })),
  });
  for (const tool of ['moodle_get_grades', 'moodle_get_progress']) {
    const { items } = await use<Grades>('tutor1', tool, { course_id: course });
    assert.deepEqual(
      items.map(({ user }) => user?.id),
      [student1],
    );
  }
});

describe('progress tools', () => {
  let course = 0;
  let essay: Activity;
  let quiz: Activity;
  let byHand: Activity;
  let byViewing: Activity;

  before(async () => {
    course = await createCourse('progress');
    await moodle('admin', 'core_course_update_courses', {
      courses: [{ id: course, enablecompletion: 1 }],
    });
    essay = await createActivity(course, 'assign', 'CT essay', {
      duedate: inDays(5),
      assignsubmission_onlinetext_enabled: 1,
      assignfeedback_comments_enabled: 1,
      submissiondrafts: 0,
    });
    quiz = await createActivity(course, 'quiz', 'CT quiz', {
      timeopen: inDays(1),
      timeclose: inDays(10),
    });
    byHand = await createActivity(course, 'page', 'CT by hand', { page: 'x', completion: 1 });
    byViewing = await createActivity(course, 'page', 'CT by viewing', {
      page: 'x',
      completion: 2,
      completionview: 1,
    });
    await moodle('teacher1', 'mod_assign_save_grade', {
      assignmentid: essay.instance,
      userid: student1,
      grade: 72.5,
      attemptnumber: -1,
      addattempt: false,
      workflowstate: '',
      applytoall: false,
      plugindata: { assignfeedbackcomments_editor: { text: '<p>Well <b>done</b></p>', format: 1 } },
    });
  });

  after(async () => {
    if (course) await deleteCourse(course);
  });

  describe('moodle_list_deadlines', () => {
    it('shows a teacher the dates of the course', async () => {
      const { items } = await use<Deadlines>('teacher1', 'moodle_list_deadlines', {
        course_id: course,
      });
      assert.deepEqual(
        items.map(({ title, cmid }) => [title, cmid]),
        [
          ['CT essay is due', essay.cmid],
          ['CT quiz closes', quiz.cmid],
        ],
      );
    });

    it('covers all courses when none is named', async () => {
      const { items } = await use<Deadlines>('teacher1', 'moodle_list_deadlines', {});
      const mine = items.filter((item) => item.course?.id === course);
      assert.deepEqual(
        mine.map(({ cmid }) => cmid),
        [essay.cmid, quiz.cmid],
      );
    });

    it('works for someone without courses or groups', async () => {
      await use<Deadlines>('admin', 'moodle_list_deadlines', {});
    });

    it('tells a student what is still to do', async () => {
      await moodle('student2', 'mod_assign_save_submission', {
        assignmentid: essay.instance,
        plugindata: { onlinetext_editor: { text: 'My essay', format: 1, itemid: 0 } },
      });
      const essayOf = async (persona: 'student1' | 'student2') => {
        const { items } = await use<Deadlines>(persona, 'moodle_list_deadlines', {
          course_id: course,
        });
        return items.find(({ cmid }) => cmid === essay.cmid);
      };
      assert.equal((await essayOf('student1'))?.to_do, 'Add submission');
      const submitted = await essayOf('student2');
      assert.ok(submitted);
      assert.equal(submitted.to_do, undefined);
    });

    it('replaces the date of an assignment by the extension', async () => {
      const { cmid, instance } = await createActivity(course, 'assign', 'CT extended', {
        allowsubmissionsfromdate: inDays(-9),
        duedate: inDays(-2),
        cutoffdate: inDays(-1),
        assignsubmission_onlinetext_enabled: 1,
      });
      const rowsOf = async (persona: 'student1' | 'student2') => {
        const { items } = await use<{
          items: { cmid?: number; time: string; overdue?: boolean; not_open?: boolean }[];
        }>(persona, 'moodle_list_deadlines', { course_id: course });
        return items.filter((item) => item.cmid === cmid);
      };
      const until = inDays(90);
      await moodle('teacher1', 'mod_assign_save_user_extensions', {
        assignmentid: instance,
        userids: [student1],
        dates: [until],
      });
      const [extended, ...others] = await rowsOf('student1');
      assert.equal(others.length, 0);
      assert.equal(Date.parse(extended?.time ?? ''), until * 1000);
      assert.deepEqual([extended?.overdue, extended?.not_open], [undefined, undefined]);
      const [closed] = await rowsOf('student2');
      assert.deepEqual([closed?.overdue, closed?.not_open], [true, true]);
      await moodle('admin', 'core_course_delete_modules', { cmids: [cmid] });
    });

    it('gives people with their own date that date only', async () => {
      const [group] = await moodle<{ id: number }[]>('teacher1', 'core_group_create_groups', {
        groups: [{ courseid: course, name: 'CT late', description: '' }],
      });
      assert.ok(group);
      await moodle('teacher1', 'core_group_add_group_members', {
        members: [{ groupid: group.id, userid: student2 }],
      });
      const [forOne, forGroup] = [inDays(15), inDays(20)];
      await moodle('teacher1', 'mod_quiz_save_overrides', {
        data: {
          quizid: quiz.instance,
          overrides: [
            { userid: student1, timeclose: forOne },
            { groupid: group.id, timeclose: forGroup },
          ],
        },
      });
      const closing = async (persona: 'teacher1' | 'student1' | 'student2') => {
        const { items } = await use<Deadlines>(persona, 'moodle_list_deadlines', {
          course_id: course,
        });
        return items
          .filter(({ cmid }) => cmid === quiz.cmid)
          .map(({ time }) => Date.parse(time) / 1000);
      };
      assert.deepEqual(await closing('student1'), [forOne]);
      assert.deepEqual(await closing('student2'), [forGroup]);
      assert.equal((await closing('teacher1')).length, 1);
    });

    it('explains itself to someone who is not in the course', async () => {
      const text = await refusal('student3', 'moodle_list_deadlines', { course_id: course });
      assert.match(text, /no access to course/);
    });
  });

  describe('moodle_get_grades', () => {
    it('gives a student their own grades and feedback', async () => {
      const grades = await use<Grades>('student1', 'moodle_get_grades', { course_id: course });
      assert.equal(grades.showing, 'one_person');
      assert.equal(grades.user?.id, student1);
      assert.equal(grades.course_total?.grade, '72.50');
      const graded = grades.items.find(({ cmid }) => cmid === essay.cmid);
      assert.equal(graded?.grade, '72.50');
      assert.equal(graded?.feedback, 'Well **done**');
      const ungraded = grades.items.find(({ cmid }) => cmid === quiz.cmid);
      assert.equal(ungraded?.status, 'not_graded');
      assert.equal(ungraded?.grade, undefined);
    });

    it('gives a student the total of each course', async () => {
      const { items } = await use<Grades>('student1', 'moodle_get_grades', {});
      const total = items.find((item) => item.course?.id === course);
      assert.equal(total?.grade, '72.50');
      assert.equal(total?.course?.name, 'Contract test of progress');
    });

    it('gives a teacher everyone, or one student', async () => {
      const all = await use<Grades>('teacher1', 'moodle_get_grades', { course_id: course });
      assert.equal(all.showing, 'all_students');
      assert.deepEqual(
        all.items.map(({ user, grades, without_grade }) => [
          user?.id,
          grades?.map(({ name, grade }) => [name, grade]),
          without_grade,
        ]),
        [
          [student1, [['CT essay', '72.50']], ['CT quiz']],
          [student2, [], ['CT essay', 'CT quiz']],
        ],
      );
      const one = await use<Grades>('teacher1', 'moodle_get_grades', {
        course_id: course,
        user_id: student1,
      });
      assert.equal(one.user?.name, 'Student Example 1');
      assert.equal(one.course_total?.grade, '72.50');
    });

    it('does not show anyone the grades of others without permission', async () => {
      const other = { course_id: course, user_id: student1 };
      assert.match(await refusal('student2', 'moodle_get_grades', other), /permission/i);
      const everywhere = await refusal('teacher1', 'moodle_get_grades', { user_id: student1 });
      assert.match(everywhere, /Give course_id too/);
    });
  });

  describe('completion', () => {
    const progressOf = (persona: 'teacher1' | 'student1' | 'student2', input = {}) =>
      use<Progress>(persona, 'moodle_get_progress', { course_id: course, ...input });

    it('lets a student tick off an activity', async () => {
      const mark = (completed: boolean) =>
        use<{ state: string }>('student1', 'moodle_set_completion', {
          cmid: byHand.cmid,
          completed,
        });
      assert.equal((await mark(true)).state, 'complete');
      const progress = await progressOf('student1');
      assert.equal(progress.showing, 'one_person');
      assert.equal(progress.completed, 1);
      const done = progress.items.find(({ cmid }) => cmid === byHand.cmid);
      assert.equal(done?.state, 'complete');
      assert.equal(done?.marked_by_hand, true);
      const waiting = progress.items.find(({ cmid }) => cmid === byViewing.cmid);
      assert.equal(waiting?.state, 'incomplete');
      assert.deepEqual(waiting?.still_to_do, ['View']);

      assert.equal((await mark(false)).state, 'incomplete');
      assert.equal((await progressOf('student1')).completed, 0);
    });

    it('refuses what cannot be ticked off', async () => {
      const mark = (cmid: number) =>
        refusal('student1', 'moodle_set_completion', { cmid, completed: true });
      assert.match(await mark(byViewing.cmid), /when its conditions are met/);
      assert.match(await mark(essay.cmid), /does not track completion/);
    });

    it('lets a teacher decide for a student, and nobody else', async () => {
      const decision = { cmid: byViewing.cmid, completed: true, user_id: student2 };
      assert.match(
        await question('teacher1', 'moodle_set_completion', decision),
        /Mark "CT by viewing" as done for Student Example 2 \(id \d+\), replacing what Moodle recorded/,
      );
      assert.match(await refusal('student1', 'moodle_set_completion', decision), /permission/i);
      assert.equal((await progressOf('student2')).completed, 0);

      const result = await use<{ state: string }>('teacher1', 'moodle_set_completion', decision);
      assert.equal(result.state, 'complete');
      const all = await progressOf('teacher1');
      assert.equal(all.showing, 'all_students');
      const row = all.items.find(({ user }) => user?.id === student2);
      assert.deepEqual([row?.completed, row?.tracked, row?.incomplete], [1, 2, ['CT by hand']]);
    });

    it('refuses to record it for someone outside the course', async () => {
      const outsider = { cmid: byViewing.cmid, completed: true, user_id: manifest.users.student3 };
      const answer = await refusal('teacher1', 'moodle_set_completion', outsider);
      assert.match(answer, /Not in the course/);
    });

    it('does not show a student the progress of another', async () => {
      const other = { course_id: course, user_id: student1 };
      assert.match(await refusal('student2', 'moodle_get_progress', other), /permission/i);
    });
  });

  describe('moodle_create_event', () => {
    const starts = new Date(inDays(3) * 1000).toISOString().replace(/\.\d+Z$/, 'Z');

    it('adds an event to a course, which students then see', async () => {
      const event = { name: 'CT exam', starts, duration_minutes: 90, course_id: course };
      assert.match(
        await question('teacher1', 'moodle_create_event', event),
        /"CT exam".*lasting 90 minutes.*"Contract test of progress", visible to everyone/,
      );
      const created = await use<{ visible_to: string }>('teacher1', 'moodle_create_event', event);
      assert.equal(created.visible_to, 'everyone in the course');
      const { items } = await use<Deadlines>('student1', 'moodle_list_deadlines', {
        course_id: course,
      });
      const seen = items.find(({ title }) => title === 'CT exam');
      assert.equal(Date.parse(seen?.time ?? ''), Date.parse(starts));
    });

    it('refuses a student who may not add course events', async () => {
      const event = { name: 'CT prank', starts, course_id: course };
      assert.match(await refusal('student1', 'moodle_create_event', event), /permission/i);
    });

    it('adds a private event', async (t) => {
      const { event_id } = await use<{ event_id: number }>('tutor1', 'moodle_create_event', {
        name: 'CT private',
        starts,
        description: 'a < b',
      });
      t.after(() =>
        moodle('tutor1', 'core_calendar_delete_calendar_events', {
          events: [{ eventid: event_id, repeat: false }],
        }),
      );
      const titles = async (persona: 'tutor1' | 'teacher1') => {
        const { items } = await use<Deadlines>(persona, 'moodle_list_deadlines', {});
        return items.map(({ title }) => title);
      };
      assert.ok((await titles('tutor1')).includes('CT private'));
      assert.ok(!(await titles('teacher1')).includes('CT private'));
    });
  });
});
