import * as z from 'zod/v4';
import { MoodleError } from '../../moodle/types.ts';
import { COMPLETION_STATES, unmetConditions } from '../shared/completion.ts';
import type { CompletionRule } from '../shared/completion.ts';
import { cmid, cursor } from '../shared/inputs.ts';
import { readModule } from '../shared/modules.ts';
import { plainName } from '../shared/names.ts';
import { readOutline } from '../shared/outline.ts';
import { page, readCursor } from '../shared/page.ts';
import { findPeople, listPeople, person, readParticipants, requireAll } from '../shared/people.ts';
import { toIso } from '../shared/time.ts';
import type { ToolContext } from '../types.ts';
import { readTool, writeTool } from '../types.ts';
import { GRADABLE_USERS, GRADE_ITEMS, listStudents, pageOfStudents } from './progress-students.ts';
import type { Student } from './progress-students.ts';

const ACTIVITY_STATUS = 'core_completion_get_activities_completion_status';
const COURSE_STATUS = 'core_completion_get_course_completion_status';
const MARK_OWN = 'core_completion_update_activity_completion_status_manually';
const OVERRIDE = 'core_completion_override_activity_completion_status';

const NOT_TRACKED = 0;
const AUTOMATIC = 2;

interface Status {
  cmid: number;
  state: number;
  timecompleted: number | null;
  isautomatic?: boolean;
  details?: CompletionRule[];
}

type NamedStatus = Status & { name: string };

const activityRow = z.strictObject({
  cmid: z.int(),
  name: z.string(),
  state: z.enum(COMPLETION_STATES),
  completed_at: z.string().optional(),
  still_to_do: z.array(z.string()).optional().describe('Conditions not met yet'),
  marked_by_hand: z
    .literal(true)
    .optional()
    .describe('The student ticks it off; otherwise Moodle decides'),
});

const studentRow = z.strictObject({
  user: person,
  completed: z.int().describe('Number of tracked activities completed'),
  tracked: z.int().describe('Number of activities that track completion'),
  incomplete: z.array(z.string()).describe('Names of activities not completed'),
});

export const getProgress = readTool({
  name: 'moodle_get_progress',
  title: 'Get progress in a course',
  description:
    'Shows which activities of a course are completed and what is still missing for the others. Students see their own progress; teachers get all students of the course unless they name one with user_id. For marks use moodle_get_grades, for due dates moodle_list_deadlines.',
  input: z.strictObject({
    course_id: z.int().positive(),
    user_id: z
      .int()
      .positive()
      .optional()
      .describe('One student. Left out: yourself, or all students of a course you teach'),
    cursor,
  }),
  output: z.strictObject({
    showing: z.enum(['one_person', 'all_students']),
    user: person.optional(),
    completed: z.int().optional().describe('Number of tracked activities completed'),
    course_completed: z
      .boolean()
      .optional()
      .describe('Absent when the course does not define what completes it'),
    items: z
      .array(z.union([activityRow, studentRow]))
      .describe('One per tracked activity or per student, as "showing" says'),
    next_cursor: z.string().optional(),
    total: z.int().optional(),
    note: z.string().optional(),
  }),
  requires: [ACTIVITY_STATUS, 'core_course_get_contents', 'core_user_get_users_by_field'],
  uses: [COURSE_STATUS, GRADABLE_USERS, GRADE_ITEMS],
  async run({ course_id, user_id, cursor }, ctx) {
    const offset = readCursor(cursor);
    const students = user_id === undefined ? await listStudents(ctx, course_id) : undefined;
    if (students) return allStudents(ctx, course_id, students, offset);
    return onePerson(ctx, course_id, user_id ?? ctx.site.userId, offset);
  },
});

async function onePerson(ctx: ToolContext, courseId: number, userId: number, offset: number) {
  const names = await activityNames(ctx, courseId);
  const [statuses, courseCompleted, [user]] = await Promise.all([
    readStatuses(ctx, courseId, userId, names),
    isCourseCompleted(ctx, courseId, userId),
    findPeople(ctx, [userId]),
  ]);
  const rows = statuses.slice(offset).map(shapeStatus);
  return {
    showing: 'one_person' as const,
    user,
    completed: statuses.filter(isDone).length,
    course_completed: courseCompleted,
    ...page(rows, { offset, hasMore: false, total: statuses.length }, ctx.maxResultChars),
    ...(statuses.length === 0 && { note: 'No activity in this course tracks completion.' }),
  };
}

async function allStudents(
  ctx: ToolContext,
  courseId: number,
  students: Student[],
  offset: number,
) {
  const names = await activityNames(ctx, courseId);
  return {
    showing: 'all_students' as const,
    ...(await pageOfStudents(ctx, students, offset, async ({ id }) => {
      const statuses = await readStatuses(ctx, courseId, id, names);
      const missing = statuses.filter((status) => !isDone(status));
      return {
        completed: statuses.length - missing.length,
        tracked: statuses.length,
        incomplete: missing.map(({ name }) => name),
      };
    })),
    ...(students.length === 0 && { note: 'No students in this course that you may see.' }),
  };
}

/** Only activities on the caller's course page: Moodle also gives the ids of hidden ones. */
async function readStatuses(
  ctx: ToolContext,
  courseId: number,
  userId: number,
  names: Map<number, string>,
): Promise<NamedStatus[]> {
  const { statuses } = await ctx.read<{ statuses: Status[] }>(ACTIVITY_STATUS, {
    courseid: courseId,
    userid: userId,
  });
  return statuses.flatMap((status) => {
    const name = names.get(status.cmid);
    return name === undefined ? [] : [{ ...status, name }];
  });
}

async function activityNames(ctx: ToolContext, courseId: number): Promise<Map<number, string>> {
  const outline = await readOutline(ctx, courseId);
  return new Map(
    outline.flatMap(({ activities }) => activities.map(({ cmid, name }) => [cmid, name] as const)),
  );
}

/** The course has no criteria, or does not track this person. */
const UNKNOWN_COMPLETION = new Set(['nocriteriaset', 'notenroled', 'usernotenroled']);

/** Undefined when Moodle does not know. */
async function isCourseCompleted(
  ctx: ToolContext,
  courseId: number,
  userId: number,
): Promise<boolean | undefined> {
  if (!ctx.availability(COURSE_STATUS).available) return undefined;
  try {
    const { completionstatus } = await ctx.read<{ completionstatus: { completed: boolean } }>(
      COURSE_STATUS,
      { courseid: courseId, userid: userId },
    );
    return completionstatus.completed;
  } catch (error) {
    if (error instanceof MoodleError && UNKNOWN_COMPLETION.has(error.code ?? '')) return undefined;
    throw error;
  }
}

/** "Failed" counts as completed in Moodle, but whoever failed still has something to do. */
function isDone({ state }: Status): boolean {
  return stateOf(state) === 'complete' || stateOf(state) === 'passed';
}

function stateOf(state: number): (typeof COMPLETION_STATES)[number] {
  return COMPLETION_STATES[state] ?? 'incomplete';
}

function shapeStatus(status: NamedStatus): z.input<typeof activityRow> {
  const { cmid, name, state, timecompleted, isautomatic, details = [] } = status;
  const missing = unmetConditions(details);
  return {
    cmid,
    name,
    state: stateOf(state),
    ...(state !== 0 && { completed_at: toIso(timecompleted) }),
    ...(missing.length > 0 && { still_to_do: missing }),
    ...(isautomatic === false && { marked_by_hand: true }),
  };
}

export const setCompletion = writeTool({
  name: 'moodle_set_completion',
  title: 'Mark an activity as done',
  risk: 'write',
  description:
    "Marks an activity as done or not done: for yourself, where the activity is ticked off by hand, or as a teacher for one student with user_id. A teacher's decision replaces what Moodle worked out, and may open or close activities that depend on it. See the current state with moodle_get_progress.",
  input: z.strictObject({
    cmid,
    completed: z.boolean().describe('false marks it as not done'),
    user_id: z.int().positive().optional().describe('For teachers: the student. Default: yourself'),
  }),
  output: z.strictObject({
    cmid: z.int(),
    user_id: z.int(),
    state: z.enum(COMPLETION_STATES),
  }),
  requires: [MARK_OWN, 'core_course_get_course_module', 'core_user_get_users_by_field'],
  uses: [OVERRIDE, ACTIVITY_STATUS, 'core_enrol_get_enrolled_users'],
  async plan({ cmid, completed, user_id }, ctx) {
    const cm = await readModule(ctx, cmid);
    const name = plainName(cm.name);
    const done = completed ? 'done' : 'not done';
    if (cm.completion === NOT_TRACKED) {
      throw new MoodleError('invalid_arguments', `"${name}" does not track completion.`);
    }
    if (user_id !== undefined && user_id !== ctx.site.userId) {
      // Refuses who may not see the progress of others, before anybody is asked to approve.
      if (ctx.availability(ACTIVITY_STATUS).available) {
        await ctx.read(ACTIVITY_STATUS, { courseid: cm.course, userid: user_id });
      }
      const people = await findPeople(ctx, [user_id]);
      // Moodle would record it for anybody, whether they are in the course or not.
      requireAll(
        people,
        await readParticipants(ctx, cm.course),
        `Not in the course of "${name}"`,
        'Find the right user_id with moodle_get_progress.',
      );
      const student = listPeople(people);
      return {
        summary: `Mark "${name}" as ${done} for ${student}, replacing what Moodle recorded.`,
        calls: [{ fn: OVERRIDE, args: { userid: user_id, cmid, newstate: completed ? 1 : 0 } }],
      };
    }
    if (cm.completion === AUTOMATIC) {
      throw new MoodleError(
        'invalid_arguments',
        `"${name}" cannot be ticked off: Moodle marks it as done when its conditions are met.`,
        { hint: 'moodle_get_progress shows which conditions are missing.' },
      );
    }
    return {
      summary: `Mark "${name}" as ${done} for yourself.`,
      calls: [{ fn: MARK_OWN, args: { cmid, completed } }],
    };
  },
  async report([result], { cmid, completed, user_id }, ctx) {
    // Only an override answers with the new state: "done" becomes "passed" after a passing grade.
    const { state = completed ? 1 : 0 } = result as { state?: number };
    return { cmid, user_id: user_id ?? ctx.site.userId, state: stateOf(state) };
  },
});
