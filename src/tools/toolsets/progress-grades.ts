import * as z from 'zod/v4';
import { MoodleError } from '../../moodle/types.ts';
import { cursor } from '../shared/inputs.ts';
import { plainName } from '../shared/names.ts';
import { page, readCursor } from '../shared/page.ts';
import { findPeople, person } from '../shared/people.ts';
import { FORMAT_HTML, toMarkdown } from '../shared/text.ts';
import { toIso } from '../shared/time.ts';
import type { ToolContext } from '../types.ts';
import { readTool } from '../types.ts';
import { GRADABLE_USERS, GRADE_ITEMS, listStudents, pageOfStudents } from './progress-students.ts';
import type { Student } from './progress-students.ts';

interface GradeItem {
  itemname: string | null;
  itemtype: string;
  cmid?: number;
  graderaw?: number | null;
  /** For display: "85.00", a word of a scale, "-" or "Error", perhaps with icons as HTML. */
  gradeformatted?: string;
  grademin?: number;
  grademax?: number;
  percentageformatted?: string;
  gradeishidden?: boolean;
  gradeneedsupdate?: boolean | null;
  gradedategraded?: number | null;
  feedback?: string;
  feedbackformat?: number;
}

const total = z.strictObject({
  grade: z.string().optional().describe('Absent when there is none to show'),
  max: z.number().optional(),
  percentage: z.string().optional(),
});

const courseRow = z.strictObject({
  course: z.strictObject({ id: z.int(), name: z.string().optional() }),
  grade: z.string().optional().describe('Course total. Absent when there is none to show'),
});

/** Moodle says neither which of the two it is, nor that something is hidden. */
const NO_TOTAL =
  'Moodle gives no total when nothing is graded yet, but also when a grade in it is hidden.';

const gradeRow = z.strictObject({
  name: z.string(),
  cmid: z.int().optional(),
  category: z.literal(true).optional().describe('A subtotal, not an activity'),
  status: z
    .enum(['graded', 'not_graded', 'no_total', 'hidden', 'being_recalculated'])
    .describe('"no_total": a category with nothing graded, or with a total kept back'),
  ...total.shape,
  hidden_from_student: z.literal(true).optional(),
  graded_at: z.string().optional(),
  feedback: z.string().optional(),
});

const studentRow = z.strictObject({
  user: person,
  course_total: total.optional().describe('Absent when there is none to show'),
  grades: z.array(
    z.strictObject({
      name: z.string(),
      cmid: z.int().optional(),
      grade: z.string(),
      max: z.number().optional(),
      hidden_from_student: z.literal(true).optional(),
    }),
  ),
  without_grade: z.array(z.string()).describe('Names of what has no grade'),
});

export const getGrades = readTool({
  name: 'moodle_get_grades',
  title: 'Get grades',
  description:
    'Gives grades from the gradebook: without course_id your total in each of your courses, with course_id every grade and feedback in that course. Teachers get all students of the course unless they name one with user_id. For the submission behind a grade, its rubric or its files, use moodle_get_submission; for quiz answers use moodle_get_quiz_attempt.',
  input: z.strictObject({
    course_id: z.int().positive().optional(),
    user_id: z
      .int()
      .positive()
      .optional()
      .describe('One student. Left out: yourself, or all students of a course you teach'),
    cursor,
  }),
  output: z.strictObject({
    showing: z.enum(['courses', 'one_person', 'all_students']),
    user: person.optional(),
    course_total: total.optional().describe('Absent when there is none to show'),
    items: z
      .array(z.union([courseRow, gradeRow, studentRow]))
      .describe('One per course, per grade or per student, as "showing" says'),
    next_cursor: z.string().optional(),
    total: z.int().optional(),
    note: z.string().optional(),
  }),
  requires: [
    GRADE_ITEMS,
    'gradereport_overview_get_course_grades',
    'core_enrol_get_users_courses',
    'core_user_get_users_by_field',
  ],
  uses: [GRADABLE_USERS],
  async run({ course_id, user_id, cursor }, ctx) {
    const offset = readCursor(cursor);
    if (course_id === undefined) return courseTotals(ctx, user_id ?? ctx.site.userId, offset);
    if (user_id !== undefined) return onePerson(ctx, course_id, user_id, offset);
    const students = await listStudents(ctx, course_id);
    if (!students) return onePerson(ctx, course_id, ctx.site.userId, offset);
    return allStudents(ctx, course_id, students, offset);
  },
});

async function courseTotals(ctx: ToolContext, userId: number, offset: number) {
  const [grades, courses, [user]] = await Promise.all([
    readCourseTotals(ctx, userId),
    ctx.read<{ id: number; fullname: string }[]>('core_enrol_get_users_courses', {
      userid: userId,
      returnusercount: false,
    }),
    findPeople(ctx, [userId]),
  ]);
  const names = new Map(courses.map(({ id, fullname }) => [id, plainName(fullname)]));
  const rows = grades.map(({ courseid, grade, rawgrade }) => ({
    course: { id: courseid, name: names.get(courseid) },
    ...(isGrade(rawgrade) && { grade: withoutTags(grade) }),
  }));
  const position = { offset, hasMore: false, total: rows.length };
  return {
    showing: 'courses' as const,
    user,
    ...page(rows.slice(offset), position, ctx.maxResultChars),
    ...(rows.some((row) => !('grade' in row)) && {
      note: `${NO_TOTAL} Give course_id to see the grades of one course.`,
    }),
    ...(rows.length === 0 && {
      note: 'No course with visible grades as a student. To see the grades of a course you teach, give course_id.',
    }),
  };
}

interface CourseTotal {
  courseid: number;
  grade: string;
  rawgrade: string | number | null;
}

async function readCourseTotals(ctx: ToolContext, userId: number): Promise<CourseTotal[]> {
  try {
    const { grades } = await ctx.read<{ grades: CourseTotal[] }>(
      'gradereport_overview_get_course_grades',
      { userid: userId },
    );
    return grades;
  } catch (error) {
    if (!(error instanceof MoodleError) || error.kind !== 'permission') throw error;
    throw new MoodleError('permission', error.message, {
      hint: 'Only administrators see the totals of other people in all courses. Give course_id too.',
      cause: error,
    });
  }
}

async function onePerson(ctx: ToolContext, courseId: number, userId: number, offset: number) {
  const { name, items } = await readGrades(ctx, courseId, userId);
  const rows = items.filter((item) => !isCourseTotal(item)).map(shapeGrade);
  const courseTotal = shapeTotal(items);
  const isKeptBack = !courseTotal && rows.some(({ status }) => status === 'graded');
  return {
    showing: 'one_person' as const,
    user: { id: userId, name },
    course_total: courseTotal,
    ...page(rows.slice(offset), { offset, hasMore: false, total: rows.length }, ctx.maxResultChars),
    ...(isKeptBack && {
      note: 'Moodle gives no course total, although there are grades: usually because one of them is hidden.',
    }),
    ...(rows.length === 0 && { note: 'Nothing in this course is graded, or none of it is shown.' }),
  };
}

async function allStudents(
  ctx: ToolContext,
  courseId: number,
  students: Student[],
  offset: number,
) {
  return {
    showing: 'all_students' as const,
    ...(await pageOfStudents(ctx, students, offset, async ({ id }) => {
      const { items } = await readGrades(ctx, courseId, id);
      const single = items.filter((item) => !isCourseTotal(item) && !isCategory(item));
      return {
        course_total: shapeTotal(items),
        grades: single.flatMap(shapeBrief),
        without_grade: single.filter((item) => gradeText(item) === undefined).map(nameOf),
      };
    })),
    ...(students.length === 0 && { note: 'No students in this course that you may see.' }),
  };
}

async function readGrades(
  ctx: ToolContext,
  courseId: number,
  userId: number,
): Promise<{ name: string | undefined; items: GradeItem[] }> {
  const { usergrades } = await ctx.read<{
    usergrades: { userfullname: string; gradeitems: GradeItem[] }[];
  }>(GRADE_ITEMS, { courseid: courseId, userid: userId });
  const [found] = usergrades;
  return { name: found?.userfullname, items: found?.gradeitems ?? [] };
}

function isCourseTotal({ itemtype }: GradeItem): boolean {
  return itemtype === 'course';
}

function isCategory({ itemtype }: GradeItem): boolean {
  return itemtype === 'category';
}

function nameOf({ itemname }: GradeItem): string {
  return itemname ? plainName(itemname) : 'Unnamed';
}

function shapeGrade(item: GradeItem): z.input<typeof gradeRow> {
  const { cmid, feedback, feedbackformat } = item;
  const status = statusOf(item);
  return {
    name: nameOf(item),
    cmid,
    category: isCategory(item) || undefined,
    status,
    ...figuresOf(item),
    ...(status === 'graded' && {
      hidden_from_student: item.gradeishidden || undefined,
      graded_at: toIso(item.gradedategraded),
    }),
    feedback: (feedbackformat === FORMAT_HTML ? toMarkdown(feedback) : feedback) || undefined,
  };
}

function shapeBrief(item: GradeItem) {
  const grade = gradeText(item);
  if (grade === undefined) return [];
  return [
    {
      name: nameOf(item),
      cmid: item.cmid,
      grade,
      max: item.grademax,
      hidden_from_student: item.gradeishidden || undefined,
    },
  ];
}

/** Without a grade there is none: its maximum depends on what has been graded so far. */
function shapeTotal(items: GradeItem[]) {
  const item = items.find(isCourseTotal);
  return item && statusOf(item) === 'graded' ? figuresOf(item) : undefined;
}

function figuresOf(item: GradeItem): z.input<typeof total> {
  const grade = gradeText(item);
  return {
    grade,
    max: item.grademax,
    percentage: grade === undefined ? undefined : item.percentageformatted,
  };
}

function statusOf(item: GradeItem): z.output<typeof gradeRow>['status'] {
  if (item.gradeneedsupdate) return 'being_recalculated';
  if (isGrade(item.graderaw, item.grademin)) return 'graded';
  if (item.gradeishidden) return 'hidden';
  return isCategory(item) ? 'no_total' : 'not_graded';
}

function gradeText(item: GradeItem): string | undefined {
  if (statusOf(item) !== 'graded') return undefined;
  return withoutTags(item.gradeformatted ?? String(item.graderaw));
}

/** "Not graded" is null, but -1 where an activity passed on its own mark for it. */
function isGrade(raw: string | number | null | undefined, min = 0): boolean {
  return raw !== null && raw !== undefined && Number(raw) >= Math.min(min, 0);
}

/** Moodle puts icons for passed, failed, hidden and overridden next to the number. */
function withoutTags(html: string): string {
  return plainName(html.replaceAll(/<[^>]*>/g, '')).trim();
}
