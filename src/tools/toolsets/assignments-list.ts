import * as z from 'zod/v4';
import { MoodleError } from '../../moodle/types.ts';
import { handInOf } from '../shared/assignment-plugins.ts';
import { cursor } from '../shared/inputs.ts';
import { noCourse, plainName } from '../shared/names.ts';
import { page, readCursor } from '../shared/page.ts';
import { READ_ACCOUNTS, readAccounts } from '../shared/people.ts';
import { toIso } from '../shared/time.ts';
import type { ToolContext } from '../types.ts';
import { readTool } from '../types.ts';
import type {
  Assignment,
  AssignmentRow,
  GradeRow,
  SubmissionStatus,
  UserFlags,
} from './assignments-moodle.ts';
import {
  READ_ASSIGNMENT,
  readAssignment,
  readFlags,
  readGrades,
  readParticipant,
  readStatus,
  submissionOf,
} from './assignments-moodle.ts';
import { describeGrade, READ_SCHEME, readScheme } from './assignments-scheme.ts';

/** The status asks Moodle once per assignment. */
const STATUSES_PER_PAGE = 20;

/** What `readRows` needs. */
const LIST_ROWS = [
  'mod_assign_list_participants',
  'mod_assign_get_submissions',
  'mod_assign_get_grades',
];

export const submissionState = z.enum(['nothing', 'draft', 'submitted', 'reopened']);

const assignmentItem = z.strictObject({
  cmid: z.int(),
  name: z.string(),
  course_id: z.int(),
  course: z.string(),
  opens: z.string().optional(),
  due: z.string().optional().describe('Work handed in later is marked late'),
  closes: z.string().optional().describe('Nothing is accepted after this without an extension'),
  hand_in: z.array(z.enum(['text', 'files', 'other'])).describe('Empty: nothing online'),
  drafts: z.boolean().describe('Saved work is a draft until it is submitted for grading'),
  group_work: z.boolean().optional(),
  max_grade: z.number().optional().describe('Absent when graded with a scale or not at all'),
  counts: z
    .strictObject({
      students: z.int(),
      drafts: z.int(),
      submitted: z.int(),
      needs_grading: z.int().optional().describe('Absent when Moodle does not tell you'),
    })
    .optional(),
  own_work: z
    .strictObject({ state: submissionState, extended_until: z.string().optional() })
    .optional()
    .describe('Whether you handed in, for a student'),
});

export const listAssignments = readTool({
  name: 'moodle_list_assignments',
  title: 'List assignments',
  description:
    'Lists the assignments of one course, or of all courses you are enrolled in, with their dates and what students hand in. With include_status a student also sees whether they handed in and any extension, and a teacher how many submissions are waiting to be graded. For the instructions of an assignment use moodle_read_activity, for the work of each student moodle_list_submissions, and for everything that is due soon moodle_list_deadlines.',
  input: z.strictObject({
    course_id: z.int().positive().optional().describe('Default: all courses you are enrolled in'),
    include_status: z
      .boolean()
      .default(false)
      .describe('Adds own_work for a student, or counts for a teacher'),
    cursor,
  }),
  output: z.strictObject({
    items: z.array(assignmentItem),
    total: z.int().optional(),
    next_cursor: z.string().optional(),
    note: z.string().optional(),
  }),
  requires: ['mod_assign_get_assignments'],
  uses: ['mod_assign_get_submission_status', ...LIST_ROWS],
  async run(input, ctx) {
    const all = await readAssignments(ctx, input.course_id);
    if (all.length === 0) return { items: [], note: noAssignments(input.course_id) };

    const offset = readCursor(input.cursor);
    const rows = all.slice(offset, input.include_status ? offset + STATUSES_PER_PAGE : undefined);
    const items = await Promise.all(
      rows.map(async (row) => ({
        ...describeAssignment(row),
        ...(input.include_status && (await describeStatus(ctx, row))),
      })),
    );
    const hasMore = offset + rows.length < all.length;
    return page(items, { offset, hasMore, total: all.length }, ctx.maxResultChars);
  },
});

type ListedAssignment = Assignment & { course: string };

async function readAssignments(
  ctx: ToolContext,
  courseId: number | undefined,
): Promise<ListedAssignment[]> {
  const { courses } = await ctx.read<{
    courses: { id: number; fullname: string; assignments: AssignmentRow[] }[];
  }>('mod_assign_get_assignments', {
    ...(courseId !== undefined && { courseids: [courseId], includenotenrolledcourses: true }),
  });
  if (courseId !== undefined && courses.length === 0) {
    throw noCourse(courseId);
  }
  return courses.flatMap(({ id, fullname, assignments }) =>
    assignments.map((row) => ({ ...row, courseId: id, course: plainName(fullname) })),
  );
}

function noAssignments(courseId: number | undefined): string {
  return courseId === undefined
    ? 'No assignments in the courses you are enrolled in. For another course, give its course_id.'
    : 'This course has no assignments that you can see.';
}

function describeAssignment(row: ListedAssignment): z.input<typeof assignmentItem> {
  return {
    cmid: row.cmid,
    name: plainName(row.name),
    course_id: row.courseId,
    course: row.course,
    opens: toIso(row.allowsubmissionsfromdate),
    due: toIso(row.duedate),
    closes: toIso(row.cutoffdate),
    hand_in: handInOf(row),
    drafts: row.submissiondrafts === 1,
    ...(row.teamsubmission === 1 && { group_work: true }),
    ...(row.grade > 0 && { max_grade: row.grade }),
  };
}

async function describeStatus(
  ctx: ToolContext,
  assignment: Assignment,
): Promise<Pick<z.input<typeof assignmentItem>, 'counts' | 'own_work'>> {
  const { gradingsummary: summary, lastattempt: last } = await readOwnStatus(ctx, assignment);
  return {
    ...(summary && { counts: await countWork(ctx, assignment, summary) }),
    ...(last && {
      own_work: {
        state: stateOf(submissionOf(assignment, last)?.status),
        extended_until: toIso(last.extensionduedate),
      },
    }),
  };
}

/**
 * Moodle counts the groups of a team assignment as students and never says that their work needs
 * grading, and it does not count unmarked work in a marking workflow. So these are counted here.
 */
async function countWork(
  ctx: ToolContext,
  assignment: Assignment,
  summary: NonNullable<SubmissionStatus['gradingsummary']>,
): Promise<z.input<typeof assignmentItem>['counts']> {
  const isTeam = assignment.teamsubmission === 1;
  if (isTeam || assignment.markingworkflow === 1) {
    const canList = LIST_ROWS.every((name) => ctx.availability(name).available);
    const { rows } = canList ? await readRows(ctx, assignment, 0) : { rows: [] };
    if (rows.length > 0) {
      return {
        students: rows.length,
        drafts: rows.filter(({ submissionstatus }) => submissionstatus === 'draft').length,
        submitted: rows.filter(({ submitted }) => submitted).length,
        needs_grading: rows.filter(({ requiregrading }) => requiregrading).length,
      };
    }
  }
  return {
    students: summary.participantcount,
    drafts: summary.submissiondraftscount,
    submitted: summary.submissionssubmittedcount,
    ...(!isTeam &&
      assignment.markingworkflow !== 1 && { needs_grading: summary.submissionsneedgradingcount }),
  };
}

async function readOwnStatus(ctx: ToolContext, assignment: Assignment): Promise<SubmissionStatus> {
  try {
    return await readStatus(ctx, assignment);
  } catch (error) {
    // Moodle refuses the whole status to managers who are not enrolled in the course.
    if (error instanceof MoodleError && error.kind === 'permission') return {};
    throw error;
  }
}

interface ParticipantRow {
  id: number;
  fullname: string;
  submitted: boolean;
  requiregrading: boolean;
  submissionstatus: string;
  groupid?: number;
  groupname?: string;
}

const FILTERS: Record<string, (row: ParticipantRow) => boolean> = {
  all: () => true,
  submitted: (row) => row.submitted,
  missing: (row) => !row.submitted,
  needs_grading: (row) => row.requiregrading,
};

/** Moodle makes a "new" record itself, for example when a teacher grades somebody without work. */
export function stateOf(status: string | undefined): z.output<typeof submissionState> {
  if (status === undefined || status === '' || status === 'new') return 'nothing';
  return submissionState.parse(status);
}

export const listSubmissions = readTool({
  name: 'moodle_list_submissions',
  title: 'List submissions',
  description:
    'Lists the students of an assignment with whether they handed in, whether the work still needs grading, their grade and any extension: use it to see who is missing or what is left to mark. Only for people who may grade. To read the work of one student use moodle_get_submission.',
  input: z.strictObject({
    cmid: z.int().positive().describe('The assignment'),
    status: z
      .enum(['all', 'submitted', 'missing', 'needs_grading'])
      .default('all')
      .describe('"missing" is everyone who has not submitted, including those with only a draft'),
    group_id: z.int().positive().optional().describe('Only members of this group'),
    cursor,
  }),
  output: z.strictObject({
    assignment: z.string(),
    due: z.string().optional(),
    items: z.array(
      z.strictObject({
        user_id: z.int(),
        name: z.string(),
        suspended: z.literal(true).optional().describe('The account cannot log in'),
        group: z.string().optional(),
        state: submissionState.describe('"reopened": may hand in again and has not yet'),
        handed_in_late: z
          .string()
          .optional()
          .describe('When, if after the due date or extension of this student'),
        needs_grading: z.boolean(),
        workflow_state: z.string().optional().describe('Of the marking workflow'),
        grade: z
          .string()
          .optional()
          .describe('As given for the work; the gradebook can differ, see moodle_get_grades'),
        grade_unknown: z
          .boolean()
          .optional()
          .describe('Moodle does not list it here; see moodle_get_submission'),
        extended_until: z.string().optional(),
      }),
    ),
    total: z.int().optional().describe('Students with this status'),
    next_cursor: z.string().optional(),
    note: z.string().optional(),
  }),
  requires: [...READ_ASSIGNMENT, ...READ_SCHEME, ...LIST_ROWS, 'mod_assign_get_user_flags'],
  uses: ['core_group_get_activity_allowed_groups', 'mod_assign_get_participant', READ_ACCOUNTS],
  async run(input, ctx) {
    const assignment = await readAssignment(ctx, input.cmid);
    const { rows, grades, groupWork } = await readRows(ctx, assignment, input.group_id ?? 0);
    const header = { assignment: assignment.name, due: toIso(assignment.duedate) };
    const matching = rows.filter((row) => FILTERS[input.status]?.(row));
    if (matching.length === 0) {
      const note = await explainEmpty(ctx, input, rows.length);
      return { ...header, items: [], total: 0, note };
    }

    const [scheme, flags] = await Promise.all([
      readScheme(ctx, assignment),
      readFlags(ctx, assignment),
    ]);
    const recorded = new Set([...groupWork, ...grades].map(({ userid }) => userid));
    const gradeOf = new Map(grades.map((row) => [row.userid, row.grade]));
    const flagsOf = new Map(flags.map((row) => [row.userid, row]));
    const offset = readCursor(input.cursor);
    const shown = matching.slice(offset, offset + STUDENTS_PER_PAGE);
    const [lateOf, accounts] = await Promise.all([
      readLate(ctx, assignment, shown, flagsOf),
      readAccounts(
        ctx,
        shown.map(({ id }) => id),
      ),
    ]);
    const items = shown.map((row) => ({
      user_id: row.id,
      name: plainName(row.fullname),
      ...(accounts.get(row.id)?.suspended && { suspended: true as const }),
      group: row.groupname && plainName(row.groupname),
      state: stateOf(row.submissionstatus),
      handed_in_late: toIso(lateOf.get(row.id)),
      needs_grading: row.requiregrading,
      ...(assignment.markingworkflow === 1 && {
        workflow_state: flagsOf.get(row.id)?.workflowstate || 'notmarked',
      }),
      grade: describeGrade(scheme, assignment, gradeOf.get(row.id)),
      ...(assignment.teamsubmission === 1 && !recorded.has(row.id) && { grade_unknown: true }),
      extended_until: toIso(flagsOf.get(row.id)?.extensionduedate),
    }));
    const hasMore = offset + shown.length < matching.length;
    const at = { offset, hasMore, total: matching.length };
    return { ...header, ...page(items, at, ctx.maxResultChars) };
  },
});

/** For work after the due date Moodle is asked once per student about a date of their own. */
const STUDENTS_PER_PAGE = 100;

/** The students with their work, those of a group with the work of the group. */
async function readRows(ctx: ToolContext, assignment: Assignment, groupId: number) {
  const [listed, grades, groupWork] = await Promise.all([
    ctx.read<ParticipantRow[]>('mod_assign_list_participants', {
      assignid: assignment.id,
      groupid: groupId,
      filter: '',
      onlyids: true,
    }),
    readGrades(ctx, assignment),
    assignment.teamsubmission === 1 ? readSubmissions(ctx, assignment) : [],
  ]);
  const participants = withGroupWork(assignment, listed, groupWork, grades);
  const graded = new Set(
    grades.filter(({ grade }) => Number(grade) >= 0).map(({ userid }) => userid),
  );
  // Moodle does not say so of work that a marking workflow has taken up without a grade.
  const rows =
    assignment.markingworkflow !== 1 || assignment.grade === 0
      ? participants
      : participants.map((row) => ({
          ...row,
          requiregrading: row.requiregrading || (row.submitted && !graded.has(row.id)),
        }));
  return { rows, grades, groupWork };
}

/** When each student handed in who did so after the date that holds for them. */
async function readLate(
  ctx: ToolContext,
  assignment: Assignment,
  students: ParticipantRow[],
  flagsOf: Map<number, UserFlags>,
): Promise<Map<number, number>> {
  const { duedate } = assignment;
  if (duedate === 0 || !students.some(({ submitted }) => submitted)) return new Map();
  const submissions = await readSubmissions(ctx, assignment, {
    status: 'submitted',
    since: duedate + 1,
  });
  const isShared = assignment.teamsubmission === 1 && assignment.requireallteammemberssubmit !== 1;
  const late = await Promise.all(
    students.map(async ({ id, submitted, groupid = 0 }): Promise<[number, number][]> => {
      const work = submissions.find((row) =>
        isShared ? row.userid === 0 && row.groupid === groupid : row.userid === id,
      );
      const extension = flagsOf.get(id)?.extensionduedate ?? 0;
      if (!work || !submitted || work.timemodified <= Math.max(duedate, extension)) return [];
      if (!extension && ctx.availability('mod_assign_get_participant').available) {
        const own = await readParticipant(ctx, assignment, id);
        if (own.duedate === 0 || work.timemodified <= own.duedate) return [];
      }
      return [[id, work.timemodified]];
    }),
  );
  return new Map(late.flat());
}

interface SubmissionRow {
  /** 0 for the work of a group. */
  userid: number;
  /** 0 also for students without a group. */
  groupid: number;
  status: string;
  timemodified: number;
}

/** With group submissions, the records of the groups and of their members. */
async function readSubmissions(
  ctx: ToolContext,
  assignment: Assignment,
  filter: { status?: string; since?: number } = {},
): Promise<SubmissionRow[]> {
  const { assignments } = await ctx.read<{
    assignments: { submissions: SubmissionRow[] }[];
  }>('mod_assign_get_submissions', { assignmentids: [assignment.id], ...filter });
  return assignments.flatMap(({ submissions }) => submissions);
}

/**
 * Where one member hands in for the group, Moodle lists the others as if they had not. Their state
 * is that of the group. Where every member has to submit, the state of each is what matters.
 */
function withGroupWork(
  assignment: Assignment,
  participants: ParticipantRow[],
  submissions: SubmissionRow[],
  grades: GradeRow[],
): ParticipantRow[] {
  if (assignment.requireallteammemberssubmit === 1) return participants;
  return participants.map((row) => {
    const work = submissions.find(
      ({ userid, groupid }) => userid === 0 && groupid === (row.groupid ?? 0),
    );
    if (!work) return row;
    const grade = grades.find(({ userid }) => userid === row.id);
    const isGraded =
      grade !== undefined && Number(grade.grade) >= 0 && grade.timemodified > work.timemodified;
    const submitted = work.status === 'submitted';
    return {
      ...row,
      submissionstatus: work.status,
      submitted,
      requiregrading: submitted && !isGraded,
    };
  });
}

async function explainEmpty(
  ctx: ToolContext,
  input: { cmid: number; status: string; group_id?: number | undefined },
  participants: number,
): Promise<string> {
  if (participants > 0) return `None of the ${participants} students has this status.`;
  const groups = input.group_id === undefined ? await readOwnGroups(ctx, input.cmid) : [];
  if (groups.length > 0) {
    const names = groups.map(({ id, name }) => `${id} "${plainName(name)}"`).join(', ');
    return `Moodle shows you students only group by group here. Give group_id: ${names}.`;
  }
  return 'There are no students here that you may see.';
}

/** With separate groups, asking for everybody gives nothing to those who may see only their own. */
async function readOwnGroups(
  ctx: ToolContext,
  cmid: number,
): Promise<{ id: number; name: string }[]> {
  if (!ctx.availability('core_group_get_activity_allowed_groups').available) return [];
  const { groups, canaccessallgroups } = await ctx.read<{
    groups: { id: number; name: string }[];
    canaccessallgroups: boolean;
  }>('core_group_get_activity_allowed_groups', { cmid });
  return canaccessallgroups ? [] : groups;
}
