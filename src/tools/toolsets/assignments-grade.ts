import * as z from 'zod/v4';
import { MoodleError } from '../../moodle/types.ts';
import { handInOf, hasPlugin } from '../shared/assignment-plugins.ts';
import { plainName } from '../shared/names.ts';
import { describePerson } from '../shared/people.ts';
import {
  dropFormatting,
  FORMAT_HTML,
  requireNoFormatting,
  toHtml,
  toMarkdown,
} from '../shared/text.ts';
import type { Plan, ToolContext } from '../types.ts';
import { writeTool } from '../types.ts';
import {
  describeFillings,
  fillCriteria,
  toAdvancedGrading,
  wrongCriteria,
} from './assignments-criteria.ts';
import type {
  Assignment,
  LastAttempt,
  StoredGrade,
  Submission,
  SubmissionStatus,
} from './assignments-moodle.ts';
import {
  editorOf,
  isAnonymous,
  isGradeHidden,
  READ_ASSIGNMENT,
  readAssignment,
  readGrade,
  readParticipant,
  readStatus,
  submissionOf,
} from './assignments-moodle.ts';
import type { CriteriaScheme, Scheme } from './assignments-scheme.ts';
import {
  describeGrade,
  gradebookGrade,
  READ_SCHEME,
  readFillings,
  readScheme,
} from './assignments-scheme.ts';

const WORKFLOW_STATES = [
  'inmarking',
  'readyforreview',
  'inreview',
  'readyforrelease',
  'released',
] as const;

const input = z.strictObject({
  cmid: z.int().positive().describe('The assignment'),
  user_id: z.int().positive().describe('The student'),
  grade: z
    .union([z.number().min(0), z.string().min(1)])
    .optional()
    .describe('Points, or the name of a scale item. Not for a rubric or marking guide'),
  criteria: z
    .array(
      z.strictObject({
        criterion_id: z.int().positive(),
        level_id: z.int().positive().optional().describe('Rubric: the chosen level'),
        score: z.number().min(0).optional().describe('Marking guide: the points given'),
        remark: z.string().optional().describe('Plain text; left out, a current remark stays'),
      }),
    )
    .min(1)
    .optional()
    .describe('For a rubric or marking guide, with ids from moodle_get_submission'),
  feedback: z
    .string()
    .optional()
    .describe('Comment for the student, plain text; replaces the current one, "" removes it'),
  drop_formatting: dropFormatting,
  workflow_state: z
    .enum(WORKFLOW_STATES)
    .optional()
    .describe('Only with a marking workflow; "released" shows the grade to the student'),
});

type Input = z.output<typeof input>;

export const gradeSubmission = writeTool({
  name: 'moodle_grade_submission',
  title: 'Grade a submission',
  description:
    'Gives one student a grade, a rubric or marking guide result, written feedback, or any of these, for the latest attempt at an assignment. Whatever you leave out keeps its current value. Read the work and the way it is graded with moodle_get_submission first. Moodle notifies the student, unless a marking workflow has not released the grade yet.',
  risk: 'write',
  input,
  output: z.strictObject({
    user_id: z.int(),
    name: z.string(),
    grade: z.string().optional().describe('As stored now; absent when there is none'),
    feedback: z.string().optional(),
    workflow_state: z.string().optional(),
    note: z.string().optional(),
  }),
  requires: [
    ...READ_ASSIGNMENT,
    ...READ_SCHEME,
    'mod_assign_get_participant',
    'mod_assign_get_submission_status',
    'mod_assign_get_grades',
    'mod_assign_save_grade',
  ],
  uses: ['core_grading_get_gradingform_instances', 'gradereport_user_get_grade_items'],

  async plan(input, ctx) {
    requireChange(input);
    const assignment = await readAssignment(ctx, input.cmid);
    const student = await readParticipant(ctx, assignment, input.user_id);
    const [status, scheme] = await Promise.all([
      readStatus(ctx, assignment, student.id, 'edit'),
      readScheme(ctx, assignment),
    ]);
    const stored = await readGrade(ctx, assignment, student.id, status);
    const isHidden = isGradeHidden(assignment, status, stored);
    const last = status.lastattempt;
    if (!last) {
      throw new MoodleError('invalid_arguments', `${student.fullname} does not hand in work here.`);
    }

    if (input.grade !== undefined || input.criteria) {
      requireOpenWorkflow(assignment, last);
      await requireUnlocked(ctx, assignment, student.id);
    }
    if (isHidden) requireGrade(input, scheme);
    const grade = await chooseGrade(ctx, assignment, scheme, input, stored);
    const feedback = chooseFeedback(assignment, status, input, stored !== undefined || isHidden);
    const workflow = chooseWorkflow(assignment, last, input.workflow_state);
    const name = plainName(student.fullname);
    const submission = submissionOf(assignment, last);
    return {
      summary: [
        `Grade ${isAnonymous(assignment) ? name : describePerson({ id: student.id, name })} for "${assignment.name}".`,
        describeWork(submission),
        grade.summary,
        feedback.summary,
        workflow.summary,
        ...describeConsequences(assignment, name, workflow.state),
      ]
        .filter(Boolean)
        .join(' '),
      calls: [
        {
          fn: 'mod_assign_save_grade',
          args: {
            assignmentid: assignment.id,
            userid: student.id,
            // Named, so that a new attempt meanwhile does not get this grade, and for the report.
            // Without a submission it is the first: reading makes Moodle create an empty one.
            attemptnumber: submission?.attemptnumber ?? FIRST_ATTEMPT,
            addattempt: false,
            applytoall: false,
            workflowstate: workflow.state,
            ...grade.args,
            ...feedback.args,
          },
        },
      ],
    };
  },

  async report(_results, input, ctx, plan) {
    const assignment = await readAssignment(ctx, input.cmid);
    const [student, status, scheme] = await Promise.all([
      readParticipant(ctx, assignment, input.user_id),
      readStatus(ctx, assignment, input.user_id, 'edit'),
      readScheme(ctx, assignment),
    ]);
    const saved = await readSaved(ctx, assignment, status, input.user_id, attemptOf(plan));
    await requireSaved(ctx, scheme, saved, input);
    const grade = describeGrade(scheme, assignment, saved.grade);
    const inGradebook =
      status.feedback && !saved.isEarlier && gradebookGrade(scheme, grade, status.feedback);
    const notes = [
      ...(handInOf(assignment).length > 0 ? [describeWork(saved.submission)] : []),
      ...saved.notes,
      ...(inGradebook ? [`The gradebook has ${inGradebook}, which is what counts.`] : []),
      ...(assignment.teamsubmission === 1 ? ['Other members of the group were not graded.'] : []),
    ].filter(Boolean);
    return {
      user_id: student.id,
      name: plainName(student.fullname),
      grade,
      feedback: toMarkdown(saved.feedback) || undefined,
      ...(assignment.markingworkflow === 1 && { workflow_state: saved.workflowState }),
      ...(notes.length > 0 && { note: notes.join(' ') }),
    };
  },
});

const FIRST_ATTEMPT = 0;

/** The attempt that the plan graded. */
function attemptOf({ calls }: Plan): number {
  const [call] = calls;
  const { attemptnumber = FIRST_ATTEMPT } = call && 'args' in call ? call.args : {};
  return Number(attemptnumber);
}

/** Moodle's value for "no grade". It also stands in where a rubric or guide decides the grade. */
const NO_GRADE = -1;

function requireChange({ grade, criteria, feedback, workflow_state }: Input): void {
  if ([grade, criteria, feedback, workflow_state].some((value) => value !== undefined)) return;
  throw new MoodleError(
    'invalid_arguments',
    'Give at least one of grade, criteria, feedback and workflow_state.',
  );
}

/** Moodle ignores a new grade in these states, even together with a change of the state. */
function requireOpenWorkflow(assignment: Assignment, { gradingstatus: state }: LastAttempt): void {
  const isLocked = state === 'readyforrelease' || state === 'released';
  if (assignment.markingworkflow !== 1 || !isLocked) return;
  throw new MoodleError(
    'invalid_arguments',
    `The marking workflow is at "${state}", where the grade cannot be changed.`,
    {
      hint: 'First call this with workflow_state "inmarking", which also hides the grade from the student. Then give the new grade together with the feedback and the final workflow_state.',
    },
  );
}

/** Without a grade, Moodle would replace the current one by "no grade". */
function requireGrade({ grade, criteria }: Input, scheme: Scheme): void {
  if (grade !== undefined || criteria || scheme.method === 'none') return;
  throw new MoodleError(
    'invalid_arguments',
    'Give the grade too: Moodle does not show whether this member of the group has one, and saving without it would erase it.',
    { hint: 'Ask the teacher which grade the student should have.' },
  );
}

interface GradeItem {
  cmid?: number | null;
  gradeislocked?: boolean | null;
  gradeisoverridden?: boolean | null;
}

/** Moodle saves the feedback but silently ignores the grade when the gradebook has fixed it. */
async function requireUnlocked(
  ctx: ToolContext,
  assignment: Assignment,
  userId: number,
): Promise<void> {
  if (!ctx.availability('gradereport_user_get_grade_items').available) return;
  const { usergrades } = await ctx.read<{ usergrades: { gradeitems: GradeItem[] }[] }>(
    'gradereport_user_get_grade_items',
    { courseid: assignment.courseId, userid: userId },
  );
  const items = usergrades.flatMap(({ gradeitems }) => gradeitems);
  const fixed = items.find(
    (item) => item.cmid === assignment.cmid && (item.gradeislocked || item.gradeisoverridden),
  );
  if (!fixed) return;
  throw new MoodleError(
    'invalid_arguments',
    `This grade is ${fixed.gradeislocked ? 'locked' : 'overridden'} in the gradebook, so Moodle would ignore a grade given here.`,
    { hint: 'A teacher has to unlock it or remove the override in the gradebook first.' },
  );
}

interface Part {
  args: Record<string, unknown>;
  summary: string;
}

async function chooseGrade(
  ctx: ToolContext,
  assignment: Assignment,
  scheme: Scheme,
  input: Input,
  stored: StoredGrade | undefined,
): Promise<Part> {
  if (scheme.method === 'hidden') {
    throw new MoodleError(
      'permission',
      'This assignment uses a rubric or marking guide that Moodle does not show you, so it cannot be graded here.',
      { hint: 'Grade it on the site, or as a teacher who may edit the course.' },
    );
  }
  const current = describeGrade(scheme, assignment, stored?.grade);
  if ('criteria' in scheme) return chooseCriteria(ctx, scheme, input, stored, current);

  if (input.criteria) {
    throw new MoodleError('invalid_arguments', 'This assignment has no rubric or marking guide.', {
      hint: `Give "grade" instead of "criteria". ${expectedGrade(scheme)}`,
    });
  }
  if (input.grade === undefined) {
    return {
      args: { grade: Number(stored?.grade ?? NO_GRADE) },
      summary: current ? `The grade stays ${current}.` : 'No grade is given.',
    };
  }
  const grade = toStoredGrade(scheme, input.grade);
  const wanted = describeGrade(scheme, assignment, String(grade));
  return {
    args: { grade },
    summary: `Grade: ${wanted}${current ? ` (now ${current})` : ''}.`,
  };
}

function toStoredGrade(scheme: Exclude<Scheme, CriteriaScheme>, grade: number | string): number {
  if (scheme.method === 'points' && typeof grade === 'number' && grade <= scheme.max) return grade;
  if (scheme.method === 'scale' && typeof grade === 'string') {
    const wanted = grade.trim().toLowerCase();
    const index = scheme.options.findIndex((option) => option.toLowerCase() === wanted);
    if (index >= 0) return index + 1;
  }
  throw new MoodleError(
    'invalid_arguments',
    `${JSON.stringify(grade)} is not a possible grade here.`,
    { hint: expectedGrade(scheme) },
  );
}

function expectedGrade(scheme: Exclude<Scheme, CriteriaScheme>): string {
  if (scheme.method === 'points') return `The grade is a number from 0 to ${scheme.max}.`;
  if (scheme.method === 'scale') {
    return `The grade is one of ${scheme.options.map((option) => `"${option}"`).join(', ')}.`;
  }
  return 'This assignment is not graded; it only takes feedback.';
}

async function chooseCriteria(
  ctx: ToolContext,
  scheme: CriteriaScheme,
  input: Input,
  stored: StoredGrade | undefined,
  current: string | undefined,
): Promise<Part> {
  if (input.grade !== undefined) {
    throw wrongCriteria(scheme, 'Moodle computes this grade itself and would ignore a number.');
  }
  const isGraded = stored !== undefined && Number(stored.grade) >= 0;
  if (!input.criteria && !isGraded) {
    return { args: { grade: NO_GRADE }, summary: 'No grade is given.' };
  }
  // Sent even for a change of feedback only: Moodle clears the grade without them.
  const chosen = isGraded ? await readFillings(ctx, scheme, stored.id) : [];
  if (!chosen && !input.criteria) {
    throw new MoodleError(
      'permission',
      'Moodle does not show you the current choices, and saving without all criteria would erase the grade.',
      {
        hint: 'Do not guess them. Ask the teacher for the choice of every criterion and give them as "criteria", or let somebody who may edit the course make this change.',
      },
    );
  }
  const fillings = fillCriteria(scheme, input.criteria ?? [], chosen);
  const change = input.criteria ? describeFillings(scheme, fillings) : 'stays as it is';
  return {
    args: { grade: NO_GRADE, advancedgradingdata: toAdvancedGrading(scheme, fillings) },
    summary: `${scheme.method === 'rubric' ? 'Rubric' : 'Marking guide'}: ${change}${current ? ` (grade now ${current})` : ''}.`,
  };
}

function chooseFeedback(
  assignment: Assignment,
  status: SubmissionStatus,
  { feedback: wanted, drop_formatting }: Input,
  mayBeGraded: boolean,
): Part {
  const current = editorOf(status.feedback?.plugins, 'comments')?.text;
  if (!hasPlugin(assignment, 'assignfeedback', 'comments')) {
    if (wanted === undefined) return { args: {}, summary: 'No written feedback.' };
    throw new MoodleError('invalid_arguments', 'This assignment does not take feedback comments.', {
      hint: 'Leave out feedback, or let a teacher switch on "Feedback comments" in its settings.',
    });
  }
  if (wanted !== undefined) {
    requireNoFormatting(wanted ? current : undefined, drop_formatting);
    return {
      args: toFeedback(wanted && toHtml(wanted)),
      summary: wanted ? `Feedback: "${wanted}".` : 'The feedback is removed.',
    };
  }
  if (mayBeGraded && !status.feedback && assignment.markingworkflow === 1) {
    throw new MoodleError(
      'invalid_arguments',
      'Give feedback too: Moodle does not show unreleased feedback over web services, and saving without it would erase any there is.',
      { hint: 'Use the full text the student should get, or "" if there is no feedback.' },
    );
  }
  return {
    args: toFeedback(current ?? ''),
    summary: current ? 'The written feedback stays as it is.' : 'No written feedback.',
  };
}

/** Always HTML: that is what Moodle's editor stores, and it reports a wrong format for comments. */
function toFeedback(html: string): Record<string, unknown> {
  return { plugindata: { assignfeedbackcomments_editor: { text: html, format: FORMAT_HTML } } };
}

function chooseWorkflow(
  assignment: Assignment,
  last: LastAttempt,
  wanted: Input['workflow_state'],
): { state: string; summary: string } {
  if (assignment.markingworkflow !== 1) {
    if (wanted === undefined) return { state: '', summary: '' };
    throw new MoodleError('invalid_arguments', 'This assignment has no marking workflow.', {
      hint: 'Leave out workflow_state: the student sees the grade as soon as it is saved.',
    });
  }
  const current = last.gradingstatus;
  if (wanted === undefined || wanted === current) {
    // Moodle has "notmarked" only as the absence of a state and refuses it as a value.
    const state = current === 'notmarked' ? '' : current;
    return { state, summary: `The marking workflow stays at "${current}".` };
  }
  return { state: wanted, summary: `Marking workflow: "${wanted}" (now "${current}").` };
}

function describeWork(submission: Submission | undefined): string {
  const status = submission?.status;
  if (status === 'submitted') return '';
  if (status === 'draft') return 'The work is still a draft that has not been submitted.';
  return 'Nothing has been handed in for this attempt.';
}

function describeConsequences(assignment: Assignment, name: string, state: string): string[] {
  const reopens =
    assignment.maxattempts !== 1 &&
    ['automatic', 'untilpass'].includes(assignment.attemptreopenmethod);
  return [
    describeVisibility(assignment, name, state),
    ...(assignment.teamsubmission === 1 ? ['Other members of the group are not graded.'] : []),
    ...(reopens
      ? [
          assignment.attemptreopenmethod === 'automatic'
            ? 'Moodle then opens a new attempt.'
            : 'Moodle opens a new attempt if the grade is below the pass mark.',
        ]
      : []),
  ];
}

function describeVisibility(assignment: Assignment, name: string, state: string): string {
  if (assignment.markingworkflow === 1 && state !== 'released') {
    return `${name} cannot see this before release.`;
  }
  if (isAnonymous(assignment)) {
    return `${name} cannot see this until the identities of the students are revealed.`;
  }
  return `${name} can see this and is notified, unless the grade is hidden in the gradebook.`;
}

interface Saved {
  gradeId?: number | undefined;
  grade?: string | undefined;
  /** Moodle does not show whether there is a grade. */
  isGradeHidden?: boolean;
  /** Stored HTML; undefined when Moodle does not show it. */
  feedback?: string | undefined;
  workflowState: string;
  submission: Submission | undefined;
  /** Moodle has opened a new attempt after the one that was graded. */
  isEarlier?: boolean;
  notes: string[];
}

async function readSaved(
  ctx: ToolContext,
  assignment: Assignment,
  status: SubmissionStatus,
  userId: number,
  attempt: number,
): Promise<Saved> {
  const workflowState = status.lastattempt?.gradingstatus ?? '';
  const submission = submissionOf(assignment, status.lastattempt);
  const earlier =
    submission && attempt < submission.attemptnumber
      ? status.previousattempts?.find(({ attemptnumber }) => attemptnumber === attempt)
      : undefined;
  if (earlier) {
    return {
      grade: earlier.grade?.grade,
      feedback: editorOf(earlier.feedbackplugins, 'comments')?.text ?? '',
      workflowState,
      submission: earlier.submission,
      isEarlier: true,
      notes: ['Moodle has opened a new attempt for the student.'],
    };
  }
  const stored = await readGrade(ctx, assignment, userId, status);
  const isHidden = isGradeHidden(assignment, status, stored);
  const isUnreleased = assignment.markingworkflow === 1 && workflowState !== 'released';
  const notes = [
    ...(isHidden ? ['The grade could not be verified: Moodle does not show it yet.'] : []),
    ...(isUnreleased
      ? ['Moodle shows the saved feedback over web services only after release.']
      : []),
  ];
  return {
    gradeId: stored?.id,
    grade: stored?.grade,
    isGradeHidden: isHidden,
    workflowState,
    submission,
    notes,
    ...(!isUnreleased &&
      !isHidden && { feedback: editorOf(status.feedback?.plugins, 'comments')?.text ?? '' }),
  };
}

/** Moodle answers with success even when it ignored the grade or the workflow state. */
async function requireSaved(
  ctx: ToolContext,
  scheme: Scheme,
  saved: Saved,
  input: Input,
): Promise<void> {
  const ignored = [
    ...((await hasCriteria(ctx, scheme, saved, input)) ? [] : ['the rubric or marking guide']),
    ...(hasGrade(scheme, saved, input) ? [] : ['the grade']),
    ...(hasFeedback(saved, input) ? [] : ['the feedback']),
    ...((input.workflow_state ?? saved.workflowState) === saved.workflowState
      ? []
      : ['the workflow state']),
  ];
  if (ignored.length === 0) return;
  throw new MoodleError(
    'moodle',
    `Moodle reported success but did not store ${ignored.join(' or ')}.`,
    {
      hint: 'You may lack the right to change it in the current workflow state, or be a marker for other students only. Read the current state with moodle_get_submission.',
    },
  );
}

function hasGrade(scheme: Scheme, saved: Saved, { grade }: Input): boolean {
  if (grade === undefined || 'criteria' in scheme || saved.isGradeHidden) return true;
  return isSameNumber(Number(saved.grade), toStoredGrade(scheme, grade));
}

/** Moodle keeps five decimals. */
function isSameNumber(stored: number, wanted: number): boolean {
  return Math.abs(stored - wanted) < 0.0001;
}

function hasFeedback(saved: Saved, { feedback }: Input): boolean {
  if (feedback === undefined || saved.feedback === undefined) return true;
  return saved.feedback === (feedback && toHtml(feedback));
}

async function hasCriteria(
  ctx: ToolContext,
  scheme: Scheme,
  saved: Saved,
  { criteria }: Input,
): Promise<boolean> {
  if (!criteria || !('criteria' in scheme) || saved.isGradeHidden) return true;
  if (Number(saved.grade ?? NO_GRADE) < 0) return false;
  if (saved.gradeId === undefined) return true;
  const fillings = await readFillings(ctx, scheme, saved.gradeId);
  if (!fillings) return true;
  return criteria.every(({ criterion_id, level_id, score = 0 }) => {
    const filling = fillings.find(({ criterionid }) => criterionid === criterion_id);
    if (scheme.method === 'rubric') return filling?.levelid === level_id;
    return filling?.score !== undefined && isSameNumber(filling.score, score);
  });
}
