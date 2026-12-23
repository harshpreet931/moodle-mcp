import * as z from 'zod/v4';
import { MoodleError } from '../../moodle/types.ts';
import { cursor } from '../shared/inputs.ts';
import { resolveModule } from '../shared/modules.ts';
import { noCourse, plainName } from '../shared/names.ts';
import { page, readCursor } from '../shared/page.ts';
import { toMarkdown } from '../shared/text.ts';
import { toIso } from '../shared/time.ts';
import type { ToolContext, Toolset } from '../types.ts';
import { readTool } from '../types.ts';
import { questionToMarkdown } from './quizzes-question.ts';

/** Moodle asks for the attempts of one student at a time. */
const STUDENTS_PER_PAGE = 25;

interface QuizRow {
  /** The instance id. Never shown to agents. */
  id: number;
  coursemodule: number;
  course: number;
  name: string;
  timeopen?: number;
  timeclose?: number;
  timelimit?: number;
  attempts?: number;
  /** What the quiz counts for in the gradebook. */
  grade?: number;
  /** The marks of all questions together; attempts store their result on this scale. */
  sumgrades?: number | null;
  hasquestions?: number;
}

async function readQuizzes(ctx: ToolContext, courseId?: number): Promise<QuizRow[]> {
  const { quizzes, warnings } = await ctx.read<{ quizzes: QuizRow[]; warnings: unknown[] }>(
    'mod_quiz_get_quizzes_by_courses',
    courseId === undefined ? {} : { courseids: [courseId] },
  );
  if (courseId !== undefined && quizzes.length === 0 && warnings.length > 0) {
    throw noCourse(courseId);
  }
  return quizzes;
}

async function readQuiz(ctx: ToolContext, courseId: number, cmid: number): Promise<QuizRow> {
  const found = (await readQuizzes(ctx, courseId)).find((quiz) => quiz.coursemodule === cmid);
  if (found) return { ...found, name: plainName(found.name) };
  throw new MoodleError('permission', `You may not open the quiz with cmid ${cmid}.`);
}

const listQuizzes = readTool({
  name: 'moodle_list_quizzes',
  title: 'List quizzes',
  description:
    'Lists the quizzes of one course, or of all courses you are enrolled in, with opening times, time limit, allowed attempts and maximum grade. For results use moodle_list_quiz_attempts; for everything that is due soon use moodle_list_deadlines.',
  input: z.strictObject({
    course_id: z.int().positive().optional().describe('Default: all courses you are enrolled in'),
    cursor,
  }),
  output: z.strictObject({
    items: z.array(
      z.strictObject({
        cmid: z.int(),
        name: z.string(),
        course_id: z.int(),
        course: z.string().optional(),
        opens: z.string().optional(),
        closes: z.string().optional(),
        time_limit_minutes: z.number().optional(),
        attempts_allowed: z.int().optional().describe('Absent: no limit'),
        max_grade: z.number().optional(),
        has_questions: z.boolean().optional().describe('Absent when you may not start it now'),
      }),
    ),
    total: z.int().optional(),
    next_cursor: z.string().optional(),
    note: z.string().optional(),
  }),
  requires: ['mod_quiz_get_quizzes_by_courses', 'core_course_get_courses_by_field'],
  async run(input, ctx) {
    const quizzes = await readQuizzes(ctx, input.course_id);
    if (quizzes.length === 0) return { items: [], note: noQuizzes(input.course_id) };

    const courses = await readCourseNames(ctx, quizzes);
    const offset = readCursor(input.cursor);
    const items = quizzes.slice(offset).map((quiz) => ({
      cmid: quiz.coursemodule,
      name: plainName(quiz.name),
      course_id: quiz.course,
      course: courses.get(quiz.course),
      opens: toIso(quiz.timeopen),
      closes: toIso(quiz.timeclose),
      time_limit_minutes: quiz.timelimit ? quiz.timelimit / 60 : undefined,
      attempts_allowed: quiz.attempts || undefined,
      max_grade: quiz.grade,
      has_questions: quiz.hasquestions === undefined ? undefined : quiz.hasquestions === 1,
    }));
    return page(items, { offset, hasMore: false, total: quizzes.length }, ctx.maxResultChars);
  },
});

function noQuizzes(courseId: number | undefined): string {
  return courseId === undefined
    ? 'No quizzes in the courses you are enrolled in. For another course, give its course_id.'
    : 'This course has no quizzes that you can see.';
}

async function readCourseNames(ctx: ToolContext, quizzes: QuizRow[]): Promise<Map<number, string>> {
  const ids = [...new Set(quizzes.map((quiz) => quiz.course))];
  const { courses } = await ctx.read<{ courses: { id: number; fullname: string }[] }>(
    'core_course_get_courses_by_field',
    { field: 'ids', value: ids.join(',') },
  );
  return new Map(courses.map(({ id, fullname }) => [id, plainName(fullname)]));
}

interface AttemptRow {
  id: number;
  quiz: number;
  userid: number;
  attempt: number;
  state: string;
  timestart: number;
  timefinish: number;
  /** Null while a question waits for manual grading, or when the caller may not see marks. */
  sumgrades: number | null;
}

const attempt = {
  attempt_id: z.int(),
  attempt: z.int().describe('1 for the first attempt of this student'),
  state: z.string().describe('"finished" once handed in; "inprogress", "overdue" or "abandoned"'),
  started: z.string().optional(),
  finished: z.string().optional(),
  grade: z.string().optional().describe('On the scale of the quiz grade'),
  ungraded: z.boolean().optional().describe('Some answers still need grading by a teacher'),
};

/** The second is the older one, which newer versions of Moodle deprecate. */
const READ_ATTEMPTS = ['mod_quiz_get_user_quiz_attempts', 'mod_quiz_get_user_attempts'] as const;
const USERS_IN_REPORT = 'mod_quiz_get_users_in_report';

const listQuizAttempts = readTool({
  name: 'moodle_list_quiz_attempts',
  title: 'List quiz attempts',
  description:
    'Lists attempts at a quiz with their state and grade: for a teacher those of every student who has started, for a student their own. Previews by teachers are left out. For the questions and answers of one attempt use moodle_get_quiz_attempt.',
  input: z.strictObject({
    cmid: z.int().positive().describe('The quiz'),
    user_id: z.int().positive().optional().describe('Only this student'),
    cursor,
  }),
  output: z.strictObject({
    quiz: z.string(),
    items: z
      .array(
        z.strictObject({
          user_id: z.int(),
          name: z.string().optional(),
          attempts: z.array(z.strictObject(attempt)),
        }),
      )
      .describe('One entry per student'),
    total: z.int().optional().describe('Students with an attempt'),
    next_cursor: z.string().optional(),
    note: z.string().optional(),
  }),
  requires: [
    'core_course_get_course_module',
    'mod_quiz_get_quizzes_by_courses',
    'mod_quiz_get_quiz_access_information',
  ],
  uses: [...READ_ATTEMPTS, USERS_IN_REPORT],
  async run(input, ctx) {
    const { courseId } = await resolveModule(ctx, input.cmid, 'quiz');
    const quiz = await readQuiz(ctx, courseId, input.cmid);
    const { canviewreports: isTeacher } = await ctx.read<{ canviewreports: boolean }>(
      'mod_quiz_get_quiz_access_information',
      { quizid: quiz.id },
    );
    const everyone = isTeacher ? await readStudents(ctx, input.cmid, input.user_id) : [];
    const students = chooseStudents(everyone, input.user_id, isTeacher, ctx);
    if (students.length === 0) {
      return { quiz: quiz.name, items: [], note: 'No student that you may see has an attempt.' };
    }

    const offset = readCursor(input.cursor);
    const shown = students.slice(offset, offset + STUDENTS_PER_PAGE);
    const items = await Promise.all(
      shown.map(async ({ id, fullname }) => ({
        user_id: id,
        name: fullname,
        attempts: (await readAttempts(ctx, quiz, id)).map((row) =>
          describeAttempt(quiz, row, isTeacher),
        ),
      })),
    );
    const hasMore = offset + shown.length < students.length;
    const at = { offset, hasMore, total: students.length };
    const nothing = items.every(({ attempts }) => attempts.length === 0);
    return {
      quiz: quiz.name,
      ...page(items, at, ctx.maxResultChars),
      ...(nothing && { note: 'No attempts yet.' }),
    };
  },
});

interface Student {
  id: number;
  fullname?: string | undefined;
}

/** Those with an attempt, from the overview report, which respects separate groups. */
async function readStudents(
  ctx: ToolContext,
  cmid: number,
  userId: number | undefined,
): Promise<Student[]> {
  if (!ctx.availability(USERS_IN_REPORT).available) {
    if (userId !== undefined) return [];
    throw new MoodleError('invalid_arguments', 'This site cannot list who has attempts.', {
      hint: `Give user_id, which moodle_list_participants finds. Listing everyone needs ${USERS_IN_REPORT}, which older versions of Moodle lack.`,
    });
  }
  const { users } = await ctx.read<{ users: Student[] }>(USERS_IN_REPORT, {
    cmid,
    mode: 'overview',
    params: JSON.stringify({ attempts: 'enrolled_with' }),
  });
  return users;
}

function chooseStudents(
  everyone: Student[],
  userId: number | undefined,
  isTeacher: boolean,
  { site }: ToolContext,
): Student[] {
  if (userId === undefined && isTeacher) return everyone;
  const id = userId ?? site.userId;
  const own = id === site.userId ? { id, fullname: site.fullName } : { id };
  return [everyone.find((student) => student.id === id) ?? own];
}

async function readAttempts(
  ctx: ToolContext,
  quiz: QuizRow,
  userId: number,
): Promise<AttemptRow[]> {
  const [current] = READ_ATTEMPTS;
  const fn = READ_ATTEMPTS.find((name) => ctx.availability(name).available) ?? current;
  const { attempts } = await ctx.read<{ attempts: AttemptRow[] }>(fn, {
    quizid: quiz.id,
    userid: userId,
    status: 'all',
  });
  return attempts;
}

function describeAttempt(quiz: QuizRow, row: AttemptRow, isTeacher: boolean) {
  const isFinished = row.state === 'finished';
  return {
    attempt_id: row.id,
    attempt: row.attempt,
    state: row.state,
    started: toIso(row.timestart),
    finished: toIso(row.timefinish),
    grade: isFinished ? describeGrade(quiz, row.sumgrades) : undefined,
    // A student gets no marks for several reasons, so only a teacher can be told this one.
    ...(isTeacher && isFinished && row.sumgrades === null && { ungraded: true }),
  };
}

/** Attempts hold marks, which are not what the quiz counts for: 2 of 3 marks may be 6.67 of 10. */
function describeGrade({ grade, sumgrades }: QuizRow, marks: number | null): string | undefined {
  if (marks === null || !grade || !sumgrades) return undefined;
  return `${round((marks * grade) / sumgrades)} / ${grade}`;
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

interface QuestionRow {
  type: string;
  questionnumber: string;
  html: string;
  status?: string;
  mark?: string;
  maxmark?: number;
  responsefileareas?: { files?: { filename: string; fileurl: string }[] }[];
}

const getQuizAttempt = readTool({
  name: 'moodle_get_quiz_attempt',
  title: 'Get a quiz attempt',
  description:
    'Shows one quiz attempt question by question: the question, the answer given, the mark, and the correct answer and feedback where the quiz allows you to see them. Students can review their own finished attempts only, and only when the teacher permits it. Find attempt ids with moodle_list_quiz_attempts. This server has no tools for taking a quiz.',
  input: z.strictObject({
    attempt_id: z.int().positive().describe('From moodle_list_quiz_attempts'),
    cursor,
  }),
  output: z.strictObject({
    quiz: z.string(),
    cmid: z.int(),
    user_id: z.int(),
    ...attempt,
    overall_feedback: z.string().optional(),
    items: z
      .array(
        z.strictObject({
          number: z.string().describe('"i" for a text between questions'),
          type: z.string(),
          status: z.string().optional(),
          mark: z.string().optional(),
          content: z.string().describe('[x] marks the chosen options'),
          files: z.array(z.strictObject({ name: z.string(), url: z.string() })).optional(),
        }),
      )
      .describe('The questions, in order'),
    total: z.int().optional(),
    next_cursor: z.string().optional(),
  }),
  requires: [
    'mod_quiz_get_attempt_review',
    'core_course_get_course_module_by_instance',
    'mod_quiz_get_quizzes_by_courses',
  ],
  async run(input, ctx) {
    const review = await readReview(ctx, input.attempt_id);
    const { cm } = await ctx.read<{ cm: { id: number; course: number } }>(
      'core_course_get_course_module_by_instance',
      { module: 'quiz', instance: review.attempt.quiz },
    );
    const quiz = await readQuiz(ctx, cm.course, cm.id);
    const isTeacher = review.attempt.userid !== ctx.site.userId;
    const feedback = review.additionaldata.find(({ id }) => id === 'feedback')?.content;
    const offset = readCursor(input.cursor);
    const items = review.questions.slice(offset).map(describeQuestion);
    const at = { offset, hasMore: false, total: review.questions.length };
    return {
      quiz: quiz.name,
      cmid: cm.id,
      user_id: review.attempt.userid,
      ...describeAttempt(quiz, review.attempt, isTeacher),
      ...(feedback && { overall_feedback: toMarkdown(feedback) }),
      ...page(items, at, ctx.maxResultChars),
    };
  },
});

interface Review {
  attempt: AttemptRow;
  additionaldata: { id: string; content: string }[];
  questions: QuestionRow[];
}

async function readReview(ctx: ToolContext, attemptId: number): Promise<Review> {
  try {
    return await ctx.read<Review>('mod_quiz_get_attempt_review', { attemptid: attemptId });
  } catch (error) {
    // Moodle says "attemptclosed" when a student's own attempt is still open.
    if (error instanceof MoodleError && error.code === 'attemptclosed') {
      throw new MoodleError('invalid_arguments', 'This attempt is not finished yet.', {
        hint: 'It can be reviewed after it is handed in on the site.',
        cause: error,
      });
    }
    throw error;
  }
}

function describeQuestion(row: QuestionRow) {
  const files = (row.responsefileareas ?? []).flatMap((area) => area.files ?? []);
  return {
    number: row.questionnumber,
    type: row.type,
    status: row.status,
    ...(row.mark && row.maxmark !== undefined && { mark: `${row.mark} / ${row.maxmark}` }),
    content: questionToMarkdown(row.html),
    ...(files.length > 0 && {
      files: files.map(({ filename, fileurl }) => ({ name: filename, url: fileurl })),
    }),
  };
}

export const toolset: Toolset = {
  name: 'quizzes',
  description: 'Quizzes and attempts',
  default: true,
  tools: [listQuizzes, listQuizAttempts, getQuizAttempt],
};
