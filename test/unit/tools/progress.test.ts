import assert from 'node:assert/strict';
import { describe, it, test } from 'node:test';
import { MoodleError } from '../../../src/moodle/types.ts';
import { toolset } from '../../../src/tools/toolsets/progress.ts';
import type { Plan, ToolContext } from '../../../src/tools/types.ts';
import { fakeContext } from '../../support/fakes.ts';
import type { Responses } from '../../support/fakes.ts';

type Data = Record<string, unknown> & { items: Record<string, unknown>[] };

/** Without the keys that are undefined, which JSON leaves out. */
function asSent(output: object): Data {
  return JSON.parse(JSON.stringify(output)) as Data;
}

async function run(name: string, input: object, ctx: ToolContext): Promise<Data> {
  const tool = toolset.tools.find((each) => each.name === name);
  assert.ok(tool?.risk === 'read');
  return asSent(tool.output.parse(await tool.run(tool.input.parse(input), ctx)));
}

async function plan(name: string, input: object, ctx: ToolContext): Promise<Plan> {
  const tool = toolset.tools.find((each) => each.name === name);
  assert.ok(tool && tool.risk !== 'read');
  return tool.plan(tool.input.parse(input), ctx);
}

const denied = () => {
  throw new MoodleError('permission', 'Not allowed', { code: 'nopermissions' });
};

describe('moodle_list_deadlines', () => {
  const FROM = '2026-01-01T00:00:00Z';
  const START = Date.parse(FROM) / 1000;
  const MINE = 'core_enrol_get_users_courses';
  const TO_DOS = 'core_calendar_get_action_events_by_timesort';
  const DATES = 'core_calendar_get_calendar_events';
  const FIND = 'core_course_get_course_module_by_instance';

  const date = (id: number, more: object = {}) => ({
    id,
    name: `Event ${id}`,
    courseid: 2,
    modulename: null,
    instance: null,
    eventtype: 'course',
    timestart: START + id,
    ...more,
  });
  const toDo = (id: number, more: object = {}) => ({
    id,
    name: `To do ${id}`,
    instance: 100 + id,
    timesort: START + id,
    course: { id: 2, fullname: 'Maths &amp; Art' },
    action: { name: 'Add submission', itemcount: 1, actionable: true, showitemcount: false },
    ...more,
  });
  const responses = (more: Responses = {}): Responses => ({
    [MINE]: [{ id: 2, fullname: 'Maths &amp; Art' }],
    [TO_DOS]: { events: [] },
    [DATES]: { events: [] },
    ...more,
  });

  it('leaves out openings and gives the cmid instead of the instance', async () => {
    const quiz = { modulename: 'quiz', instance: 7 };
    const ctx = fakeContext(
      responses({
        [DATES]: {
          events: [
            date(1, { ...quiz, eventtype: 'open' }),
            date(2, { ...quiz, eventtype: 'close' }),
            date(3, { modulename: 'workshop', instance: 1, eventtype: 'opensubmission' }),
          ],
        },
        [FIND]: { cm: { id: 55, course: 2 } },
      }),
    );
    const { items } = await run('moodle_list_deadlines', { from: FROM }, ctx);
    assert.deepEqual(items, [
      {
        title: 'Event 2',
        time: '2026-01-01T00:00:02.000Z',
        cmid: 55,
        course: { id: 2, name: 'Maths & Art' },
      },
    ]);
  });

  it('prefers the to-do over the plain date, with the number of things waiting', async () => {
    const action = { name: 'Grade', itemcount: 3, actionable: true, showitemcount: true };
    const ctx = fakeContext(
      responses({
        [DATES]: { events: [date(1, { modulename: 'assign', instance: 9 })] },
        [TO_DOS]: { events: [toDo(1, { action })] },
      }),
    );
    const { items } = await run('moodle_list_deadlines', { from: FROM }, ctx);
    assert.equal(items.length, 1);
    assert.equal(items[0]?.to_do, 'Grade (3)');
    assert.equal(items[0]?.cmid, 101);
    assert.equal(items[0]?.overdue, true);
  });

  it('looks back for overdue work only when no start is given', async () => {
    const starts = async (input: object) => {
      const ctx = fakeContext(responses());
      await run('moodle_list_deadlines', input, ctx);
      const args = (fn: string) => ctx.reads.find((read) => read.fn === fn)?.args;
      const dates = args(DATES)?.options as { timestart: number };
      return dates.timestart - Number(args(TO_DOS)?.timesortfrom);
    };
    assert.equal(await starts({}), 14 * 86_400);
    assert.equal(await starts({ from: FROM }), 0);
  });

  it('does without private events when a deleted course broke them', async () => {
    const broken = ({ options }: { options: { userevents?: boolean } }) => {
      if (options.userevents === false) {
        const general = date(3, { modulename: 'quiz', instance: 9 });
        return { events: [date(1), general] };
      }
      throw new MoodleError('not_found', 'No record', { code: 'invalidrecordunknown' });
    };
    const ctx = fakeContext(
      responses({
        [DATES]: broken,
        [TO_DOS]: { events: [toDo(2)] },
        [FIND]: { cm: { id: 102, course: 2 } },
      }),
    );
    const { items, note } = await run('moodle_list_deadlines', { from: FROM }, ctx);
    assert.deepEqual(
      items.map(({ title }) => title),
      ['Event 1', 'To do 2'],
    );
    assert.match(String(note), /Private calendar events are missing.*administrator/);
  });

  it('does not call work to do that nobody hands in online', async () => {
    const offline = (id: number, timesort: number) =>
      toDo(id, {
        timesort,
        modulename: 'assign',
        action: { name: 'Add submission', itemcount: 1, actionable: false, showitemcount: false },
      });
    const today = Math.floor(Date.now() / 1000);
    const enabled = { subtype: 'assignsubmission', name: 'enabled', value: '1' };
    const ctx = fakeContext(
      responses({
        [TO_DOS]: {
          events: [offline(1, today - 5 * 86_400), offline(2, today + 60), offline(3, today + 61)],
        },
        mod_assign_get_assignments: {
          courses: [
            {
              assignments: [
                { id: 1, cmid: 101, nosubmissions: 1, configs: [] },
                { id: 2, cmid: 102, configs: [{ ...enabled, plugin: 'comments' }] },
                { id: 3, cmid: 103, configs: [{ ...enabled, plugin: 'file' }] },
              ],
            },
          ],
        },
      }),
    );
    const { items } = await run('moodle_list_deadlines', {}, ctx);
    // The first is over. The third takes files, but has closed.
    assert.deepEqual(
      items.map(({ cmid, to_do, not_open }) => [cmid, to_do, not_open]),
      [
        [102, undefined, undefined],
        [103, 'Add submission', true],
      ],
    );
  });

  it('says when work is not possible now', async () => {
    const action = { name: 'Attempt', itemcount: 1, actionable: false, showitemcount: false };
    const ctx = fakeContext(responses({ [TO_DOS]: { events: [toDo(1, { action })] } }));
    const { items } = await run('moodle_list_deadlines', { from: FROM }, ctx);
    assert.deepEqual([items[0]?.to_do, items[0]?.not_open], ['Attempt', true]);
  });

  it('gives an extended assignment once, with the date of the extension', async () => {
    const LATER = Math.floor(Date.now() / 1000) + 400 * 86_400;
    const assign = { modulename: 'assign', courseid: null, eventtype: 'extension' };
    const extensions = [
      date(8, { ...assign, instance: 1, timestart: LATER }),
      date(9, { ...assign, instance: 2, timestart: START + 5 }),
    ];
    const ctx = fakeContext(
      responses({
        [TO_DOS]: { events: [toDo(1)] },
        [DATES]: ({ options }: { options: { siteevents?: boolean } }) => ({
          events:
            options.siteevents === false
              ? extensions
              : [extensions[1], date(2, { modulename: 'assign', instance: 2, eventtype: 'due' })],
        }),
        [FIND]: ({ instance }: { instance: number }) => ({
          cm: { id: 100 + instance, course: 2 },
        }),
      }),
    );
    const { items } = await run('moodle_list_deadlines', { from: FROM }, ctx);
    const iso = (seconds: number) => new Date(seconds * 1000).toISOString();
    assert.deepEqual(
      items.map(({ title, cmid, time, originally, overdue }) => [
        title,
        cmid,
        time,
        originally,
        overdue,
      ]),
      [
        ['Event 2', 102, iso(START + 5), iso(START + 2), undefined],
        ['To do 1', 101, iso(LATER), iso(START + 1), undefined],
      ],
    );
  });

  it('asks each assignment for the extension when the calendar is broken', async () => {
    const broken = ({ options }: { options: { userevents?: boolean } }) => {
      if (options.userevents === false) return { events: [] };
      throw new MoodleError('not_found', 'No record', { code: 'invalidrecordunknown' });
    };
    const ctx = fakeContext(
      responses({
        [TO_DOS]: { events: [toDo(1)] },
        [DATES]: broken,
        mod_assign_get_assignments: {
          courses: [{ assignments: [1, 2].map((id) => ({ id, cmid: 100 + id })) }],
        },
        mod_assign_get_submission_status: { lastattempt: { extensionduedate: START + 9 } },
      }),
    );
    const { items } = await run('moodle_list_deadlines', { from: FROM }, ctx);
    assert.equal(items[0]?.time, new Date((START + 9) * 1000).toISOString());
    const asked = ctx.reads.filter(({ fn }) => fn === 'mod_assign_get_submission_status');
    assert.deepEqual(
      asked.map(({ args }) => args),
      [{ assignid: 1 }],
    );
  });

  it('collects more to-dos than Moodle gives at once', async () => {
    const all = Array.from({ length: 60 }, (_, i) => toDo(i + 1));
    const ctx = fakeContext(
      responses({
        [TO_DOS]: ({ aftereventid = 0 }: { aftereventid?: number }) => ({
          events: all.filter(({ id }) => id > aftereventid).slice(0, 50),
        }),
      }),
    );
    const first = await run('moodle_list_deadlines', { from: FROM }, ctx);
    assert.equal(first.total, 60);
    const rest = { from: FROM, cursor: first.next_cursor };
    const second = await run('moodle_list_deadlines', rest, ctx);
    assert.equal(second.items[0]?.title, 'To do 26');
  });

  it('keeps to one course, and finds the course of a personal extension', async () => {
    const extension = { courseid: null, modulename: 'assign', eventtype: 'extension' };
    const ctx = fakeContext(
      responses({
        core_course_get_courses_by_field: { courses: [{ id: 2, fullname: 'Maths' }] },
        [DATES]: {
          events: [
            date(1, { ...extension, instance: 1 }),
            date(2, { ...extension, instance: 2 }),
            date(3, { courseid: null, eventtype: 'user' }),
          ],
        },
        [TO_DOS]: { events: [toDo(4, { course: { id: 3, fullname: 'Other' } })] },
        [FIND]: ({ instance }: { instance: number }) => ({
          cm: { id: 50 + instance, course: instance === 1 ? 2 : 3 },
        }),
      }),
    );
    const { items } = await run('moodle_list_deadlines', { course_id: 2, from: FROM }, ctx);
    assert.deepEqual(
      items.map(({ cmid }) => cmid),
      [51],
    );
  });

  it('explains an empty answer to someone without courses', async () => {
    const ctx = fakeContext(responses({ [MINE]: [] }));
    const { items, note } = await run('moodle_list_deadlines', {}, ctx);
    assert.deepEqual(items, []);
    assert.match(String(note), /not enrolled in any course/);
    const asked = ctx.reads.find(({ fn }) => fn === DATES);
    assert.ok(asked && !('events' in asked.args), 'nothing empty can be sent');
  });

  it('refuses a period that ends before it starts', async () => {
    const input = { from: FROM, to: '2025-12-31T00:00:00Z' };
    await assert.rejects(
      run('moodle_list_deadlines', input, fakeContext(responses())),
      /later than "from"/,
    );
  });
});

describe('moodle_get_grades', () => {
  const ITEMS = 'gradereport_user_get_grade_items';
  const STUDENTS = 'core_grades_get_gradable_users';

  const item = (itemname: string, more: object) => ({
    itemname,
    itemtype: 'mod',
    cmid: 1,
    grademin: 0,
    grademax: 100,
    ...more,
  });
  const total = { itemname: null, itemtype: 'course', graderaw: 8, gradeformatted: '8.00' };
  const report = (...gradeitems: object[]) => ({
    usergrades: [{ userfullname: 'Ann', gradeitems }],
  });
  const one = (gradeitem: object) => {
    const ctx = fakeContext({ [ITEMS]: report(gradeitem) });
    return run('moodle_get_grades', { course_id: 2, user_id: 9 }, ctx);
  };

  const cases: [string, object, object][] = [
    [
      'a dash',
      { graderaw: null, gradeformatted: '-', percentageformatted: '-' },
      { status: 'not_graded' },
    ],
    [
      'minus one',
      { graderaw: -1, gradeformatted: '-1.00', percentageformatted: '-1.00 %' },
      { status: 'not_graded' },
    ],
    [
      'an error while Moodle recalculates',
      { graderaw: 50, gradeformatted: 'Error', gradeneedsupdate: true },
      { status: 'being_recalculated' },
    ],
    [
      'a dash for a hidden grade',
      { graderaw: null, gradeformatted: '-', gradeishidden: true },
      { status: 'hidden' },
    ],
  ];
  for (const [what, moodle, expected] of cases) {
    it(`does not show ${what} as a grade`, async () => {
      const { items } = await one(item('Essay', moodle));
      assert.deepEqual(items, [{ name: 'Essay', cmid: 1, max: 100, ...expected }]);
    });
  }

  it('gives no course total before anything is graded', async () => {
    const result = await one({ ...total, graderaw: null, gradeformatted: '-', grademax: 601 });
    assert.equal(result.course_total, undefined);
  });

  it('says that a missing total does not mean that nothing is graded', async () => {
    const category = {
      itemname: 'Labs',
      itemtype: 'category',
      graderaw: null,
      gradeformatted: '-',
    };
    const none = { ...total, graderaw: null, gradeformatted: '-' };
    const graded = item('Essay', { graderaw: 5, gradeformatted: '5.00' });
    const ctx = fakeContext({ [ITEMS]: report(graded, category, none) });
    const result = await run('moodle_get_grades', { course_id: 2, user_id: 9 }, ctx);
    assert.equal(result.items[1]?.status, 'no_total');
    assert.match(String(result.note), /no course total, although there are grades/);

    const overview = fakeContext({
      gradereport_overview_get_course_grades: {
        grades: [{ courseid: 2, grade: '-', rawgrade: null }],
      },
      core_enrol_get_users_courses: [{ id: 2, fullname: 'Maths' }],
      core_user_get_users_by_field: [],
    });
    const { note } = await run('moodle_get_grades', {}, overview);
    assert.match(String(note), /also when a grade in it is hidden/);
  });

  it('removes icons and keeps words of a scale', async () => {
    const gradeformatted = '<i class="icon" title="Pass"></i>Good &amp; clear';
    const { items } = await one(item('Essay', { graderaw: 2, gradeformatted }));
    assert.equal(items[0]?.grade, 'Good & clear');
  });

  it('shows a negative grade where the activity allows one', async () => {
    const { items } = await one(
      item('Quiz', { graderaw: -1, gradeformatted: '-1.00', grademin: -5 }),
    );
    assert.equal(items[0]?.grade, '-1.00');
  });

  it('shows a student who names nobody their own grades', async () => {
    const ctx = fakeContext({ [STUDENTS]: denied, [ITEMS]: report(total) });
    const result = await run('moodle_get_grades', { course_id: 2 }, ctx);
    assert.equal(result.showing, 'one_person');
    assert.deepEqual(result.user, { id: ctx.site.userId, name: 'Ann' });
    assert.deepEqual(result.course_total, { grade: '8.00' });
    assert.match(String(result.note), /Nothing in this course is graded/);
  });

  describe('for a whole course', () => {
    const students = Array.from({ length: 25 }, (_, i) => ({
      id: i + 1,
      fullname: `S${i + 1}`,
    }));
    const course = (answer: unknown) =>
      fakeContext({ [STUDENTS]: { users: students }, [ITEMS]: answer });

    it('asks only for the students of the page', async () => {
      const ctx = course(report(total));
      const first = await run('moodle_get_grades', { course_id: 2 }, ctx);
      assert.equal(first.items.length, 20);
      assert.equal(first.total, 25);
      assert.equal(ctx.reads.filter(({ fn }) => fn === ITEMS).length, 20);
      const rest = await run('moodle_get_grades', { course_id: 2, cursor: first.next_cursor }, ctx);
      assert.deepEqual(rest.items[0]?.user, { id: 21, name: 'S21' });
      assert.equal(rest.next_cursor, undefined);
    });

    it('marks what the student does not see', async () => {
      const hidden = item('Essay', { graderaw: 5, gradeformatted: '5.00', gradeishidden: true });
      const { items } = await run('moodle_get_grades', { course_id: 2 }, course(report(hidden)));
      assert.deepEqual(items[0]?.grades, [
        { name: 'Essay', cmid: 1, grade: '5.00', max: 100, hidden_from_student: true },
      ]);
    });

    it('has Moodle recalculate when it refuses to list students before that', async () => {
      let recalculated = false;
      const ctx = fakeContext({
        [STUDENTS]: () => {
          if (recalculated) return { users: [{ id: 1, fullname: 'Ann' }] };
          throw new MoodleError('moodle', 'Recalculate', { code: 'gradesneedregrading' });
        },
        [ITEMS]: () => {
          recalculated = true;
          return report(total);
        },
      });
      const { items } = await run('moodle_get_grades', { course_id: 2 }, ctx);
      assert.deepEqual(items[0]?.course_total, { grade: '8.00' });
    });
  });
});

describe('moodle_get_progress', () => {
  const STATUS = 'core_completion_get_activities_completion_status';

  it('counts a failed activity as unfinished and says what is missing', async () => {
    const ctx = fakeContext({
      core_grades_get_gradable_users: denied,
      core_user_get_users_by_field: [{ id: 4, fullname: 'Ann' }],
      core_completion_get_course_completion_status: () => {
        throw new MoodleError('moodle', 'No criteria', { code: 'nocriteriaset' });
      },
      core_course_get_contents: [
        {
          name: 'General',
          modules: [
            { id: 1, name: 'Quiz' },
            { id: 2, name: 'Page' },
          ],
        },
      ],
      [STATUS]: {
        statuses: [
          {
            cmid: 1,
            state: 3,
            timecompleted: 1,
            isautomatic: true,
            details: [
              { rulevalue: { status: 1, description: 'Receive a grade' } },
              { rulevalue: { status: 0, description: 'Receive a passing grade' } },
            ],
          },
          { cmid: 2, state: 2, timecompleted: 1, isautomatic: true, details: [] },
          { cmid: 3, state: 0, timecompleted: 0, isautomatic: true, details: [] },
        ],
      },
    });
    const result = await run('moodle_get_progress', { course_id: 2 }, ctx);
    assert.equal(result.completed, 1);
    assert.equal(result.course_completed, undefined);
    assert.equal(result.items[0]?.state, 'failed');
    assert.deepEqual(result.items[0]?.still_to_do, ['Receive a passing grade']);
    // Moodle gives the ids of activities that are hidden from the caller too.
    assert.deepEqual(
      result.items.map(({ name }) => name),
      ['Quiz', 'Page'],
    );
  });
});

test('an error of the completion report is not taken for a course without criteria', async () => {
  const ctx = fakeContext({
    core_grades_get_gradable_users: denied,
    core_user_get_users_by_field: [],
    core_course_get_contents: [],
    core_completion_get_activities_completion_status: { statuses: [] },
    core_completion_get_course_completion_status: () => {
      throw new MoodleError('moodle', 'Database error', { code: 'dmlreadexception' });
    },
  });
  await assert.rejects(run('moodle_get_progress', { course_id: 2 }, ctx), /Database error/);
});

describe('moodle_set_completion', () => {
  const context = (completion: number) =>
    fakeContext({
      core_course_get_course_module: { cm: { course: 2, name: 'Quiz', completion } },
      core_enrol_get_enrolled_users: [{ id: 77, fullname: 'Ann' }],
      core_user_get_users_by_field: [],
    });

  it('treats a teacher who names themselves as marking their own', async () => {
    const ctx = context(1);
    const input = { cmid: 1, completed: true, user_id: ctx.site.userId };
    const { summary, calls } = await plan('moodle_set_completion', input, ctx);
    assert.equal(summary, 'Mark "Quiz" as done for yourself.');
    assert.deepEqual(calls, [
      {
        fn: 'core_completion_update_activity_completion_status_manually',
        args: { cmid: 1, completed: true },
      },
    ]);
  });

  it('tells the person approving when a name could not be checked', async () => {
    const input = { cmid: 1, completed: false, user_id: 77 };
    const { summary } = await plan('moodle_set_completion', input, context(2));
    assert.match(summary, /as not done for user 77 \(name not visible to you\)/);
  });

  it('refuses a student who names somebody else, before anybody is asked', async () => {
    const ctx = fakeContext({
      core_course_get_course_module: { cm: { course: 2, name: 'Quiz', completion: 1 } },
      core_enrol_get_enrolled_users: [{ id: 77, fullname: 'Ann' }],
      core_user_get_users_by_field: [],
      core_completion_get_activities_completion_status: denied,
    });
    const input = { cmid: 1, completed: true, user_id: 77 };
    await assert.rejects(plan('moodle_set_completion', input, ctx), /Not allowed/);
  });

  it('refuses people who are not in the course', async () => {
    const input = { cmid: 1, completed: true, user_id: 78 };
    await assert.rejects(plan('moodle_set_completion', input, context(2)), /Not in the course/);
  });
});

describe('moodle_create_event', () => {
  it('escapes the description and sends no course for a private event', async () => {
    const input = {
      name: 'Read',
      starts: '2026-03-01T17:00:00+05:30',
      duration_minutes: 30,
      description: 'a < b',
    };
    const { summary, calls } = await plan('moodle_create_event', input, fakeContext({}));
    assert.match(summary, /at 2026-03-01T11:30:00.000Z, lasting 30 minutes to your own calendar/);
    assert.deepEqual(calls, [
      {
        fn: 'core_calendar_create_calendar_events',
        args: {
          events: [
            {
              name: 'Read',
              timestart: 1_772_364_600,
              eventtype: 'user',
              timeduration: 1800,
              description: '<p>a &lt; b</p>',
              format: 1,
            },
          ],
        },
      },
    ]);
  });

  it('refuses a name that Moodle cannot store', async () => {
    const named = (name: string) =>
      plan('moodle_create_event', { name, starts: '2026-03-01T17:00:00Z' }, fakeContext({}));
    await assert.rejects(named('Bring <pencil>'), /Names cannot contain/);
    await assert.rejects(named('x'.repeat(256)), /255/);
  });
});
