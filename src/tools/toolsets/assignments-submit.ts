import * as z from 'zod/v4';
import { MoodleError } from '../../moodle/types.ts';
import { hasPlugin, settingOf } from '../shared/assignment-plugins.ts';
import {
  dropFormatting,
  FORMAT_HTML,
  requireNoFormatting,
  toHtml,
  toMarkdown,
} from '../shared/text.ts';
import { toIso } from '../shared/time.ts';
import type { ToolContext } from '../types.ts';
import { writeTool } from '../types.ts';
import type { Assignment, LastAttempt, Submission } from './assignments-moodle.ts';
import {
  editorOf,
  filesOf,
  READ_ASSIGNMENT,
  readAssignment,
  readStatus,
  submissionOf,
} from './assignments-moodle.ts';
import { stateOf, submissionState } from './assignments-list.ts';

const acceptStatement = z
  .boolean()
  .default(false)
  .describe(
    'True only if the student has read the submission statement of this assignment and told you that they accept it. Never decide this for them.',
  );

const handedIn = z.strictObject({
  assignment: z.string(),
  state: submissionState.describe('"draft" is not handed in yet'),
  saved_at: z.string().optional(),
  text: z.string().optional().describe('The start of the text'),
  files: z.array(z.string()).optional(),
  note: z.string().optional(),
});

export const saveSubmission = writeTool({
  name: 'moodle_save_submission',
  title: 'Save a submission',
  description:
    'Saves your own work for an assignment: text, uploaded files, or both. Whatever you leave out stays as it is. If the assignment uses drafts the work stays a draft until moodle_submit_for_grading; if it does not, saving hands the work in at once. The result and the approval request say which of the two applies.',
  risk: 'write',
  input: z.strictObject({
    cmid: z.int().positive().describe('The assignment'),
    text: z
      .string()
      .min(1)
      .optional()
      .describe('The whole text, in plain text; replaces the current text'),
    draft_item_id: z
      .int()
      .positive()
      .optional()
      .describe('Files from moodle_upload_file; they replace all files of the submission'),
    drop_formatting: dropFormatting,
    accept_submission_statement: acceptStatement,
  }),
  output: handedIn,
  requires: [...READ_ASSIGNMENT, 'mod_assign_get_submission_status', 'mod_assign_save_submission'],
  uses: ['core_files_get_files'],

  async plan(input, ctx) {
    if (input.text === undefined && input.draft_item_id === undefined) {
      throw new MoodleError('invalid_arguments', 'Give text, draft_item_id, or both.');
    }
    const { assignment, last, submission } = await readOwnWork(ctx, input.cmid, 'edit');
    requireTimerStarted(assignment, submission);
    const statement = isFinal(assignment)
      ? requireStatement(assignment, input.accept_submission_statement)
      : '';
    const text = chooseText(assignment, submission, input.text, input.drop_formatting);
    const files = await chooseFiles(ctx, assignment, submission, input.draft_item_id);
    return {
      summary: [
        `Save your work for "${assignment.name}".`,
        text.summary,
        files.summary,
        describeOutcome(assignment, last),
        statement,
      ]
        .filter(Boolean)
        .join(' '),
      calls: [
        {
          fn: 'mod_assign_save_submission',
          args: { assignmentid: assignment.id, plugindata: { ...text.args, ...files.args } },
        },
      ],
    };
  },

  report: (_results, { cmid, draft_item_id }, ctx) => reportWork(ctx, cmid, draft_item_id),
});

export const submitForGrading = writeTool({
  name: 'moodle_submit_for_grading',
  title: 'Submit for grading',
  description:
    'Hands in the draft you saved for an assignment. Afterwards you cannot change it unless a teacher returns it to draft. Save the work with moodle_save_submission first; assignments without drafts are already handed in by saving. If the assignment asks for a submission statement, the student has to accept it.',
  risk: 'write',
  input: z.strictObject({
    cmid: z.int().positive().describe('The assignment'),
    accept_submission_statement: acceptStatement,
  }),
  output: handedIn,
  requires: [
    ...READ_ASSIGNMENT,
    'mod_assign_get_submission_status',
    'mod_assign_submit_for_grading',
  ],

  async plan(input, ctx) {
    const { assignment, last, submission } = await readOwnWork(ctx, input.cmid, 'unfiltered');
    if (isFinal(assignment)) {
      throw new MoodleError(
        'invalid_arguments',
        `"${assignment.name}" has no drafts: saving hands the work in.`,
        { hint: 'Work saved with moodle_save_submission is already handed in.' },
      );
    }
    // Moodle would hand in an empty submission without complaint.
    if (!last.cansubmit) throw nothingToSubmit(assignment, last, submission);
    const statement = requireStatement(assignment, input.accept_submission_statement);
    return {
      summary: [
        `Hand in your work for "${assignment.name}": ${describeContent(submission)}.`,
        'It cannot be changed afterwards unless a teacher returns it to draft.',
        ...(assignment.teamsubmission === 1 ? ['This is the work of your whole group.'] : []),
        statement,
      ]
        .filter(Boolean)
        .join(' '),
      calls: [
        {
          fn: 'mod_assign_submit_for_grading',
          args: {
            assignmentid: assignment.id,
            acceptsubmissionstatement: input.accept_submission_statement,
          },
        },
      ],
    };
  },

  report: (_results, { cmid }, ctx) => reportWork(ctx, cmid),
});

interface OwnWork {
  assignment: Assignment;
  last: LastAttempt;
  submission: Submission | undefined;
}

/** Moodle's own refusals do not say why, so the reasons are checked here. */
async function readOwnWork(
  ctx: ToolContext,
  cmid: number,
  text: 'unfiltered' | 'edit',
): Promise<OwnWork> {
  const assignment = await readAssignment(ctx, cmid);
  const { lastattempt: last } = await readStatus(ctx, assignment, undefined, text);
  if (!last) {
    throw new MoodleError(
      'permission',
      `${ctx.site.fullName} is not a student here and cannot hand in work.`,
      { hint: 'Only students can hand in work, and only their own.' },
    );
  }
  const submission = submissionOf(assignment, last);
  const reason = last.canedit ? undefined : whyClosed(assignment, last, submission);
  if (reason) throw new MoodleError('invalid_arguments', reason);
  return { assignment, last, submission };
}

function whyClosed(
  assignment: Assignment,
  last: LastAttempt,
  submission: Submission | undefined,
): string {
  const { name, allowsubmissionsfromdate: opens, cutoffdate: closes } = assignment;
  if (last.caneditowner && assignment.preventsubmissionnotingroup === 1) {
    const problem = last.usergroups?.length ? 'more than one group' : 'no group';
    return `You are in ${problem}, and "${name}" takes work only from members of exactly one. Ask the teacher.`;
  }
  if (last.locked) return `A teacher has locked your submission for "${name}".`;
  if (submission?.status === 'submitted' && !isFinal(assignment)) {
    return `Your work for "${name}" is already handed in. Only a teacher can return it to draft.`;
  }
  const dates = [
    ...(opens ? [`opens ${toIso(opens)}`] : []),
    ...(closes ? [`closes ${toIso(closes)}`] : []),
  ];
  return `"${name}" does not accept work from you now${dates.length > 0 ? ` (${dates.join(', ')})` : ''}.`;
}

function isFinal(assignment: Assignment): boolean {
  return assignment.submissiondrafts !== 1;
}

/** Moodle does not check over web services that the student started the clock. */
function requireTimerStarted(assignment: Assignment, submission: Submission | undefined): void {
  if (!assignment.timelimit || submission?.timestarted) return;
  throw new MoodleError(
    'user_action_required',
    `"${assignment.name}" has a time limit of ${Math.ceil(assignment.timelimit / 60)} minutes that has not been started.`,
    { hint: 'The student has to begin it on the site; the clock runs from then on.' },
  );
}

/**
 * The statement, for the person who approves. Moodle only checks it when a draft is submitted, so
 * for assignments without drafts this is the only check.
 */
function requireStatement(assignment: Assignment, accepted: boolean): string {
  const statement = toMarkdown(assignment.submissionstatement);
  if (assignment.requiresubmissionstatement !== 1 || !statement) return '';
  if (accepted) return `The student accepts this statement: "${statement}"`;
  throw new MoodleError(
    'user_action_required',
    `To hand in "${assignment.name}" the student has to accept this statement: "${statement}"`,
    {
      hint: 'Show it to the student. Only if they say that they accept it, call again with accept_submission_statement true.',
    },
  );
}

interface Part {
  args: Record<string, unknown>;
  summary: string;
}

/** The text is always sent where the assignment takes one: Moodle fails or empties it otherwise. */
function chooseText(
  assignment: Assignment,
  submission: Submission | undefined,
  wanted: string | undefined,
  mayDropFormatting: boolean,
): Part {
  if (!hasPlugin(assignment, 'assignsubmission', 'onlinetext')) {
    if (wanted === undefined) return { args: {}, summary: '' };
    throw new MoodleError('invalid_arguments', `"${assignment.name}" does not take text.`, {
      hint: 'Upload a file with moodle_upload_file and give its draft_item_id.',
    });
  }
  if (wanted !== undefined) requireShortEnough(assignment, wanted);
  const current = editorOf(submission?.plugins, 'onlinetext');
  if (wanted === undefined) {
    return {
      // The format of an empty text changes when Moodle creates its record, even while a person is
      // asked to approve, who would then be asked again.
      args: current?.text
        ? toOnlineText(current.text, current.format)
        : toOnlineText('', FORMAT_HTML),
      summary: current?.text ? 'The current text stays.' : '',
    };
  }
  requireNoFormatting(current?.text, mayDropFormatting);
  return {
    args: toOnlineText(toHtml(wanted), FORMAT_HTML),
    summary: `${current?.text ? 'New text, replacing the current one' : 'Text'}: "${wanted}".`,
  };
}

/** Moodle refuses a text that is too long without a reason, after it has replaced the files. */
function requireShortEnough(assignment: Assignment, text: string): void {
  const setting = (name: string) => settingOf(assignment, 'assignsubmission', 'onlinetext', name);
  if (setting('wordlimitenabled') !== '1') return;
  const most = Number(setting('wordlimit'));
  // A word is anything between spaces, line breaks and dashes; a hyphen does not end one.
  const count = text.match(/[^\p{Z}\p{Cc}\u2013\u2014]+/gu)?.length ?? 0;
  if (count <= most) return;
  throw new MoodleError(
    'invalid_arguments',
    `The text has ${count} words; "${assignment.name}" takes at most ${most}.`,
  );
}

function toOnlineText(text: string, format: number): Record<string, unknown> {
  // Item 0 leaves the images inside the text alone; an empty draft area would delete them.
  return { onlinetext_editor: { text, format, itemid: 0 } };
}

async function chooseFiles(
  ctx: ToolContext,
  assignment: Assignment,
  submission: Submission | undefined,
  draftItemId: number | undefined,
): Promise<Part> {
  const current = filesOf(submission?.plugins, 'file').map(({ name }) => name);
  if (draftItemId === undefined) {
    return { args: {}, summary: current.length > 0 ? `Files kept: ${current.join(', ')}.` : '' };
  }
  if (!hasPlugin(assignment, 'assignsubmission', 'file')) {
    throw new MoodleError('invalid_arguments', `"${assignment.name}" does not take files.`, {
      hint: 'Give the work as text.',
    });
  }
  const files = await readUploaded(ctx, draftItemId);
  const uploaded = files.map(({ filename }) => filename);
  requireFewEnough(assignment, files.length);
  requireSmallEnough(assignment, files);
  const types = requireAllowedTypes(assignment, uploaded);
  const replaced = current.length > 0 ? `, replacing ${current.join(', ')}` : '';
  return {
    args: { files_filemanager: draftItemId },
    summary: `Files: ${uploaded.join(', ')}${replaced}.${types}`,
  };
}

interface Uploaded {
  filename: string;
  filesize: number;
  isdir: boolean;
}

/** Moodle takes a wrong or expired id for "no files" and would delete those already there. */
async function readUploaded(ctx: ToolContext, draftItemId: number): Promise<Uploaded[]> {
  const { files } = await ctx.read<{ files: Uploaded[] }>('core_files_get_files', {
    contextid: -1,
    contextlevel: 'user',
    instanceid: ctx.site.userId,
    component: 'user',
    filearea: 'draft',
    itemid: draftItemId,
    filepath: '/',
    filename: '',
  });
  const uploaded = files.filter(({ isdir }) => !isdir);
  if (uploaded.length > 0) return uploaded;
  throw new MoodleError(
    'invalid_arguments',
    `There are no uploaded files with id ${draftItemId}.`,
    {
      hint: 'Upload the files again with moodle_upload_file.',
    },
  );
}

/** Moodle silently drops the files that are too many. */
function requireFewEnough(assignment: Assignment, count: number): void {
  const most = Number(
    settingOf(assignment, 'assignsubmission', 'file', 'maxfilesubmissions') ?? count,
  );
  if (count <= most) return;
  throw new MoodleError(
    'invalid_arguments',
    `"${assignment.name}" takes at most ${most} files, not ${count}.`,
  );
}

/** Moodle silently drops the files that are too large, after it has deleted the current ones. */
function requireSmallEnough(assignment: Assignment, files: Uploaded[]): void {
  // 0 stands for a limit of the site, which Moodle does not tell.
  const most =
    Number(settingOf(assignment, 'assignsubmission', 'file', 'maxsubmissionsizebytes')) || Infinity;
  const refused = files.filter(({ filesize }) => filesize > most);
  if (refused.length === 0) return;
  const names = refused.map(({ filename, filesize }) => `${filename} (${filesize} bytes)`);
  throw new MoodleError(
    'invalid_arguments',
    `${names.join(', ')} cannot be handed in: "${assignment.name}" takes files of at most ${most} bytes.`,
  );
}

/**
 * Moodle takes any type over web services, although its own form does not. Types are extensions or
 * names like `document`, whose extensions only the site knows: those are for the person to check.
 */
function requireAllowedTypes(assignment: Assignment, files: string[]): string {
  const setting = settingOf(assignment, 'assignsubmission', 'file', 'filetypeslist') ?? '';
  const types = setting
    .toLowerCase()
    .replaceAll('*.', '.')
    .split(/[\s,;:"']+/)
    .filter(Boolean);
  if (types.length === 0 || types.includes('*')) return '';
  const refused = files.filter((name) => !types.some((type) => name.toLowerCase().endsWith(type)));
  if (refused.length === 0) return '';
  const rule = `"${assignment.name}" takes only ${types.join(', ')}`;
  if (types.some((type) => !type.startsWith('.'))) return ` ${rule}.`;
  throw new MoodleError('invalid_arguments', `${refused.join(', ')} cannot be handed in: ${rule}.`);
}

function describeOutcome(assignment: Assignment, last: LastAttempt): string {
  const forGroup = assignment.teamsubmission === 1 ? ' This changes the work of your group.' : '';
  if (isFinal(assignment)) {
    const again = last.gradingstatus === 'graded' ? ' It has already been graded.' : '';
    return `This hands the work in at once.${again}${forGroup}`;
  }
  return `It stays a draft until it is submitted for grading.${forGroup}`;
}

function nothingToSubmit(
  assignment: Assignment,
  last: LastAttempt,
  submission: Submission | undefined,
): MoodleError {
  if (last.submission?.status === 'submitted') {
    return new MoodleError(
      'invalid_arguments',
      `You have already submitted "${assignment.name}"; other members of your group still have to.`,
    );
  }
  const isEmpty = describeContent(submission) === EMPTY;
  return new MoodleError(
    'invalid_arguments',
    isEmpty
      ? `Nothing is saved for "${assignment.name}" yet.`
      : `Moodle does not let you submit "${assignment.name}" now.`,
    { hint: isEmpty ? 'Save the work with moodle_save_submission first.' : 'Ask the teacher.' },
  );
}

const EMPTY = 'nothing';

function describeContent(submission: Submission | undefined): string {
  const text = toMarkdown(editorOf(submission?.plugins, 'onlinetext')?.text);
  const files = filesOf(submission?.plugins, 'file').map(({ name }) => name);
  const parts = [
    ...(text ? [`text of ${text.split(/\s+/).length} words`] : []),
    ...(files.length > 0 ? [`files ${files.join(', ')}`] : []),
  ];
  return parts.join(' and ') || EMPTY;
}

const SHOWN_TEXT_CHARS = 200;

/** Reads the work back, because it shows what Moodle really kept. */
async function reportWork(
  ctx: ToolContext,
  cmid: number,
  draftItemId?: number,
): Promise<z.input<typeof handedIn>> {
  const assignment = await readAssignment(ctx, cmid);
  const { lastattempt: last } = await readStatus(ctx, assignment);
  const submission = submissionOf(assignment, last);
  const state = stateOf(submission?.status);
  const text = toMarkdown(editorOf(submission?.plugins, 'onlinetext')?.text);
  const files = filesOf(submission?.plugins, 'file').map(({ name }) => name);
  const waiting = last?.submissiongroupmemberswhoneedtosubmit?.length ?? 0;
  const uploaded = draftItemId === undefined ? [] : await readUploaded(ctx, draftItemId);
  const dropped = uploaded.map(({ filename }) => filename).filter((name) => !files.includes(name));
  const notes = [
    ...(dropped.length > 0
      ? [`Moodle did not keep ${dropped.join(', ')}, perhaps because of a size limit of the site.`]
      : []),
    ...(state === 'draft' ? [describeDraft(assignment, last, waiting)] : []),
  ];
  return {
    assignment: assignment.name,
    state,
    saved_at: toIso(submission?.timemodified),
    ...(text && { text: text.slice(0, SHOWN_TEXT_CHARS) }),
    ...(files.length > 0 && { files }),
    ...(notes.length > 0 && { note: notes.join(' ') }),
  };
}

function describeDraft(
  assignment: Assignment,
  last: LastAttempt | undefined,
  waiting: number,
): string {
  const submitted = assignment.teamsubmission === 1 && last?.submission?.status === 'submitted';
  return submitted
    ? `You have submitted. ${waiting} other members of your group still have to.`
    : 'Not handed in yet. Use moodle_submit_for_grading when the work is ready.';
}
