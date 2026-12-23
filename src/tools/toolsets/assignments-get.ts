import * as z from 'zod/v4';
import { MoodleError } from '../../moodle/types.ts';
import { cursor } from '../shared/inputs.ts';
import { plainName } from '../shared/names.ts';
import { readCursor } from '../shared/page.ts';
import { textPart } from '../shared/text-part.ts';
import { shorten, toMarkdown } from '../shared/text.ts';
import { toIso } from '../shared/time.ts';
import type { ToolContext } from '../types.ts';
import { readTool } from '../types.ts';
import type {
  Assignment,
  Feedback,
  FileInfo,
  PreviousAttempt,
  Submission,
  SubmissionStatus,
} from './assignments-moodle.ts';
import {
  editorOf,
  filesOf,
  isGradeHidden,
  READ_ASSIGNMENT,
  readAssignment,
  readGrade,
  readParticipant,
  readStatus,
  submissionOf,
} from './assignments-moodle.ts';
import { stateOf, submissionState } from './assignments-list.ts';
import type { CriteriaScheme, Scheme } from './assignments-scheme.ts';
import {
  describeGrade,
  gradebookGrade,
  READ_SCHEME,
  readFillings,
  readScheme,
} from './assignments-scheme.ts';

const file = z.strictObject({ name: z.string(), url: z.string(), size: z.int().describe('Bytes') });

const grading = z
  .strictObject({
    method: z.enum(['none', 'points', 'scale', 'rubric', 'guide', 'hidden']),
    max_grade: z.number().optional(),
    options: z.array(z.string()).optional().describe('Of the scale, worst first'),
    criteria: z
      .array(
        z.strictObject({
          criterion_id: z.int(),
          description: z.string(),
          levels: z
            .array(
              z.strictObject({ level_id: z.int(), score: z.number(), description: z.string() }),
            )
            .optional(),
          max_score: z.number().optional(),
        }),
      )
      .optional(),
  })
  .describe('How it is graded; "hidden" is a rubric or guide that you may not see');

const result = z.strictObject({
  criterion_id: z.int(),
  level_id: z.int().optional(),
  score: z.number().optional(),
  remark: z.string().optional(),
});

export const getSubmission = readTool({
  name: 'moodle_get_submission',
  title: 'Get a submission',
  description:
    'Shows what one student handed in for an assignment: the text, links to the files, the grade, the feedback, and the rubric or marking guide it is graded with. Without user_id it is your own work. Read it before moodle_grade_submission, which needs the criterion and level ids shown here. Open the files with moodle_read_file.',
  input: z.strictObject({
    cmid: z.int().positive().describe('The assignment'),
    user_id: z.int().positive().optional().describe('The student; default is you'),
    attempt: z
      .int()
      .positive()
      .optional()
      .describe('An earlier attempt, to read it in full; default is the latest'),
    cursor,
  }),
  output: z.strictObject({
    assignment: z.string(),
    user_id: z.int(),
    name: z.string(),
    state: submissionState.describe('"reopened": may hand in again and has not yet'),
    saved_at: z.string().optional().describe('Last change; the hand-in time once submitted'),
    due: z.string().optional().describe('For this student, without the extension'),
    extended_until: z.string().optional(),
    can_still_hand_in: z.boolean(),
    group_work: z.boolean().optional(),
    attempt: z.int().optional(),
    text: z.string().optional().describe('Written by the student'),
    next_cursor: z.string().optional().describe('Present when there is more text or feedback'),
    files: z.array(file).optional(),
    grading,
    grade: z.string().optional(),
    graded_at: z.string().optional(),
    results: z.array(result).optional().describe('What was chosen for each criterion'),
    feedback: z.string().optional(),
    feedback_files: z.array(file).optional(),
    workflow_state: z.string().optional().describe('Students see grades only once "released"'),
    previous_attempts: z
      .array(
        z.strictObject({
          attempt: z.int(),
          state: submissionState,
          text: z.string().optional(),
          files: z.array(file).optional(),
          grade: z.string().optional(),
          graded_at: z.string().optional(),
          feedback: z.string().optional(),
        }),
      )
      .optional()
      .describe('Long texts are cut short; read them with "attempt"'),
    note: z.string().optional(),
  }),
  requires: [
    ...READ_ASSIGNMENT,
    ...READ_SCHEME,
    'mod_assign_get_submission_status',
    'mod_assign_get_participant',
    'mod_assign_get_grades',
  ],
  uses: ['core_grading_get_gradingform_instances'],
  async run(input, ctx) {
    const assignment = await readAssignment(ctx, input.cmid);
    const student = await readStudent(ctx, assignment, input.user_id);
    const [status, scheme] = await Promise.all([
      readStatus(ctx, assignment, student.id),
      readScheme(ctx, assignment),
    ]);
    const last = status.lastattempt;
    if (!last) throw noSubmitter(student);

    const latest = submissionOf(assignment, last);
    const earlier = findEarlier(status, latest, input.attempt);
    const submission = earlier ? earlier.submission : latest;
    const { feedback = '', ...result } = earlier
      ? await describeEarlier(ctx, assignment, scheme, earlier)
      : await describeResult(ctx, assignment, scheme, status, student);
    const { text = '', files } = contentOf(submission);
    return {
      assignment: assignment.name,
      user_id: student.id,
      name: student.name,
      state: stateOf(submission?.status),
      ...(submission && {
        saved_at: submission.status === 'new' ? undefined : toIso(submission.timemodified),
        attempt: submission.attemptnumber + 1,
      }),
      // Half the result at most, so that the grading details always fit next to a long essay.
      ...textParts(text, feedback, input.cursor, Math.floor(ctx.maxResultChars / 2)),
      files,
      due: toIso(student.due),
      extended_until: toIso(last.extensionduedate),
      can_still_hand_in: last.caneditowner,
      ...(assignment.teamsubmission === 1 && { group_work: true }),
      grading: describeScheme(scheme),
      ...result,
      ...(assignment.markingworkflow === 1 && { workflow_state: last.gradingstatus }),
      ...(!earlier &&
        status.previousattempts && {
          previous_attempts: listEarlier(
            assignment,
            scheme,
            status.previousattempts,
            Math.floor(ctx.maxResultChars / 4),
          ),
        }),
    };
  },
});

interface Student {
  id: number;
  name: string;
  due: number;
  isCaller: boolean;
}

async function readStudent(
  ctx: ToolContext,
  assignment: Assignment,
  userId = ctx.site.userId,
): Promise<Student> {
  const { site } = ctx;
  if (userId === site.userId) {
    return { id: userId, name: site.fullName, due: assignment.duedate, isCaller: true };
  }
  const { fullname, duedate } = await readParticipant(ctx, assignment, userId);
  return { id: userId, name: plainName(fullname), due: duedate, isCaller: false };
}

function noSubmitter({ name, isCaller }: Student): MoodleError {
  return new MoodleError('invalid_arguments', `${name} does not hand in work here.`, {
    hint: isCaller
      ? 'Give the user_id of a student, from moodle_list_submissions.'
      : 'Moodle does not show the work of this person.',
  });
}

/** Undefined for the latest attempt. */
function findEarlier(
  { previousattempts = [] }: SubmissionStatus,
  latest: Submission | undefined,
  wanted: number | undefined,
): PreviousAttempt | undefined {
  const last = (latest?.attemptnumber ?? 0) + 1;
  if (wanted === undefined || wanted === last) return undefined;
  const found = previousattempts.find(({ attemptnumber }) => attemptnumber + 1 === wanted);
  if (found) return found;
  throw new MoodleError('not_found', `There is no attempt ${wanted}; the latest is ${last}.`);
}

function listEarlier(
  assignment: Assignment,
  scheme: Scheme,
  attempts: PreviousAttempt[],
  maxChars: number,
) {
  const most = Math.floor(maxChars / attempts.length / 2);
  return attempts.map((attempt) => {
    const { text, files } = contentOf(attempt.submission);
    const { feedback, ...mark } = markOf(assignment, scheme, attempt);
    return {
      attempt: attempt.attemptnumber + 1,
      state: stateOf(attempt.submission?.status),
      text: text && shorten(text, most),
      files,
      ...mark,
      feedback: feedback && shorten(feedback, most),
    };
  });
}

function markOf(assignment: Assignment, scheme: Scheme, attempt: PreviousAttempt) {
  const grade = describeGrade(scheme, assignment, attempt.grade?.grade);
  return {
    grade,
    ...(grade !== undefined && { graded_at: toIso(attempt.grade?.timemodified) }),
    feedback: feedbackOf(attempt.feedbackplugins),
  };
}

async function describeEarlier(
  ctx: ToolContext,
  assignment: Assignment,
  scheme: Scheme,
  attempt: PreviousAttempt,
): Promise<Result> {
  const { results, note } = await readResults(ctx, scheme, attempt.grade?.id);
  return { ...markOf(assignment, scheme, attempt), results, ...(note && { note }) };
}

function feedbackOf(plugins: Feedback['plugins']): string | undefined {
  return toMarkdown(editorOf(plugins, 'comments')?.text) || undefined;
}

/** One cursor runs through the text and then the feedback, as if they were a single text. */
function textParts(text: string, feedback: string, cursor: string | undefined, maxChars: number) {
  const { text: part, next_cursor } = textPart(text + feedback, cursor, maxChars);
  const boundary = Math.max(text.length - readCursor(cursor), 0);
  return {
    text: part.slice(0, boundary) || undefined,
    feedback: part.slice(boundary) || undefined,
    ...(next_cursor && { next_cursor }),
  };
}

function contentOf(submission: Submission | undefined): { text?: string; files?: FileInfo[] } {
  const text = toMarkdown(editorOf(submission?.plugins, 'onlinetext')?.text);
  const files = filesOf(submission?.plugins, 'file');
  return { ...(text && { text }), ...(files.length > 0 && { files }) };
}

function describeScheme(scheme: Scheme): z.input<typeof grading> {
  const { method } = scheme;
  if (method === 'points') return { method, max_grade: scheme.max };
  if (method === 'scale') return { method, options: scheme.options };
  if (method === 'none' || method === 'hidden') return { method };
  return {
    method,
    criteria: scheme.criteria.map(({ id, description, levels, maxScore }) => ({
      criterion_id: id,
      description,
      max_score: maxScore,
      levels: levels?.map((level) => ({
        level_id: level.id,
        score: level.score,
        description: level.description,
      })),
    })),
  };
}

interface Result {
  grade?: string | undefined;
  graded_at?: string | undefined;
  feedback?: string | undefined;
  feedback_files?: FileInfo[];
  results?: z.input<typeof result>[] | undefined;
  note?: string;
}

async function describeResult(
  ctx: ToolContext,
  assignment: Assignment,
  scheme: Scheme,
  status: SubmissionStatus,
  student: Student,
): Promise<Result> {
  const { feedback } = status;
  if (!feedback) {
    return student.isCaller ? {} : describeUnreleased(ctx, assignment, scheme, status, student.id);
  }
  const files = filesOf(feedback.plugins, 'file');
  const annotated = filesOf(feedback.plugins, 'editpdf', 'download');
  // The display and the date come from the gradebook, which still has those of an earlier attempt.
  const given = describeGrade(scheme, assignment, feedback.grade?.grade);
  const inGradebook = student.isCaller ? undefined : gradebookGrade(scheme, given, feedback);
  const { results, note } = await readResults(ctx, scheme, given ? feedback.grade?.id : undefined);
  const notes = [
    ...(inGradebook
      ? [`${given} was given for this work; the gradebook changed it, by hand or as a penalty.`]
      : []),
    ...(note ? [note] : []),
  ];
  return {
    ...(given && {
      grade: toMarkdown(feedback.gradefordisplay) || given,
      graded_at: toIso(feedback.gradeddate),
    }),
    feedback: feedbackOf(feedback.plugins),
    ...(files.length + annotated.length > 0 && { feedback_files: [...files, ...annotated] }),
    results,
    ...(notes.length > 0 && { note: notes.join(' ') }),
  };
}

/** Moodle's status leaves out the grade until a marking workflow releases it, even for teachers. */
async function describeUnreleased(
  ctx: ToolContext,
  assignment: Assignment,
  scheme: Scheme,
  status: SubmissionStatus,
  userId: number,
): Promise<Result> {
  const stored = await readGrade(ctx, assignment, userId, status);
  if (isGradeHidden(assignment, status, stored)) {
    return { note: 'Moodle does not show whether this member of the group has a grade yet.' };
  }
  const grade = describeGrade(scheme, assignment, stored?.grade);
  if (!stored || grade === undefined) return {};
  const { results, note } = await readResults(ctx, scheme, stored.id);
  return {
    grade,
    results,
    note: ['The grade is not released.', UNRELEASED_FEEDBACK, note].filter(Boolean).join(' '),
  };
}

const UNRELEASED_FEEDBACK =
  'Moodle shows the feedback over web services only after release, so there may be some.';
const HIDDEN_RESULTS =
  'What was chosen for each criterion is recorded, but Moodle does not show it to you here.';

async function readResults(
  ctx: ToolContext,
  scheme: Scheme,
  gradeId: number | undefined,
): Promise<Pick<Result, 'results' | 'note'>> {
  if (gradeId === undefined || !('criteria' in scheme)) return {};
  const fillings = await readFillings(ctx, scheme, gradeId);
  if (!fillings) return { note: HIDDEN_RESULTS };
  if (fillings.length === 0) return {};
  const results = fillings.map(({ criterionid, levelid, score, remark }) => ({
    criterion_id: criterionid,
    level_id: levelid,
    score: score ?? scoreOf(scheme, criterionid, levelid),
    remark: remark || undefined,
  }));
  return { results };
}

function scoreOf({ criteria }: CriteriaScheme, criterionId: number, levelId?: number) {
  const levels = criteria.find(({ id }) => id === criterionId)?.levels;
  return levels?.find(({ id }) => id === levelId)?.score;
}
