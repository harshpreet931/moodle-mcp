import { MoodleError } from '../../moodle/types.ts';
import type { AssignmentPlugins } from '../shared/assignment-plugins.ts';
import { resolveModule } from '../shared/modules.ts';
import { plainName } from '../shared/names.ts';
import type { ToolContext } from '../types.ts';

/** The settings of an assignment, by Moodle's names. Dates include overrides for the caller. */
export interface AssignmentRow extends AssignmentPlugins {
  /** The instance id. Never shown to agents. */
  id: number;
  cmid: number;
  name: string;
  allowsubmissionsfromdate: number;
  duedate: number;
  cutoffdate: number;
  /** Most points; the negated id of a scale; or 0 for feedback without a grade. */
  grade: number;
  submissiondrafts: number;
  teamsubmission: number;
  requireallteammemberssubmit: number;
  /** 1 when only members of exactly one group may hand in. */
  preventsubmissionnotingroup: number;
  /** Anonymous marking, until `revealidentities` is 1. */
  blindmarking: number;
  revealidentities: number;
  markingworkflow: number;
  attemptreopenmethod: string;
  maxattempts: number;
  requiresubmissionstatement: number;
  submissionstatement?: string;
  timelimit?: number;
}

export interface Assignment extends AssignmentRow {
  courseId: number;
}

interface PluginFile {
  filename: string;
  filesize: number;
  fileurl: string;
}

export interface Plugin {
  type: string;
  fileareas?: { area: string; files: PluginFile[] }[];
  editorfields?: { name: string; text: string; format: number }[];
}

export interface Submission {
  attemptnumber: number;
  timemodified: number;
  timestarted?: number | null;
  /** `new` when Moodle made the record itself and the student has saved nothing. */
  status: 'new' | 'draft' | 'submitted' | 'reopened';
  plugins?: Plugin[];
}

export interface LastAttempt {
  submission?: Submission;
  teamsubmission?: Submission;
  submissiongroupmemberswhoneedtosubmit?: number[];
  usergroups?: number[];
  locked: boolean;
  /** Whether the caller may change this work. */
  canedit: boolean;
  /** Whether the student may still hand in, whoever is asking. Ignores a missing group. */
  caneditowner: boolean;
  cansubmit: boolean;
  extensionduedate: number | null;
  /** The marking workflow state, or `graded` or `notgraded` where there is no workflow. */
  gradingstatus: string;
}

export interface Feedback {
  grade?: { id: number; attemptnumber: number; grade: string };
  /** From the gradebook, which may have another grade than `grade`. Null while marking is anonymous. */
  gradefordisplay: string | null;
  gradeddate: number | null;
  plugins?: Plugin[];
}

export interface PreviousAttempt {
  attemptnumber: number;
  submission?: Submission;
  grade?: { id: number; grade: string; timemodified: number };
  feedbackplugins?: Plugin[];
}

export interface SubmissionStatus {
  gradingsummary?: {
    participantcount: number;
    submissiondraftscount: number;
    submissionssubmittedcount: number;
    submissionsneedgradingcount: number;
  };
  /** Absent for people who do not hand in work, such as teachers. */
  lastattempt?: LastAttempt;
  /** Absent until there is a grade or a comment and, with a marking workflow, until its release. */
  feedback?: Feedback;
  /** Newest first. */
  previousattempts?: PreviousAttempt[];
}

/** What `readAssignment` needs, for `requires`. */
export const READ_ASSIGNMENT = ['core_course_get_course_module', 'mod_assign_get_assignments'];

export async function readAssignment(ctx: ToolContext, cmid: number): Promise<Assignment> {
  const { courseId } = await resolveModule(ctx, cmid, 'assign');
  const { courses } = await ctx.read<{ courses: { assignments: AssignmentRow[] }[] }>(
    'mod_assign_get_assignments',
    { courseids: [courseId], includenotenrolledcourses: true },
  );
  const found = courses.flatMap((course) => course.assignments).find((row) => row.cmid === cmid);
  if (!found) {
    throw new MoodleError('permission', `You may not open the assignment with cmid ${cmid}.`);
  }
  return { ...found, name: plainName(found.name), courseId };
}

/** The work, grade and feedback of one person; of the caller when there is no `userId`. */
export function readStatus(
  ctx: ToolContext,
  assignment: Assignment,
  userId?: number,
  text: 'unfiltered' | 'edit' = 'unfiltered',
): Promise<SubmissionStatus> {
  return ctx.read(
    'mod_assign_get_submission_status',
    { assignid: assignment.id, ...(userId !== undefined && { userid: userId }) },
    { text },
  );
}

/** The submission that counts: with group submissions it belongs to the group. */
export function submissionOf(
  assignment: AssignmentRow,
  last: LastAttempt | undefined,
): Submission | undefined {
  return assignment.teamsubmission ? last?.teamsubmission : last?.submission;
}

export interface Participant {
  id: number;
  /** "Participant 12" while marking is anonymous. */
  fullname: string;
  /** Includes an override for this person, but not an extension. */
  duedate: number;
}

/** Someone who hands in work here. Refuses callers who may not see the grades. */
export async function readParticipant(
  ctx: ToolContext,
  assignment: Assignment,
  userId: number,
): Promise<Participant> {
  try {
    return await ctx.read<Participant>('mod_assign_get_participant', {
      assignid: assignment.id,
      userid: userId,
    });
  } catch (error) {
    throw explainParticipant(error, assignment, userId);
  }
}

function explainParticipant(error: unknown, assignment: Assignment, userId: number): unknown {
  if (!(error instanceof MoodleError)) return error;
  if (error.code === 'usernotincourse') {
    return new MoodleError(
      'invalid_arguments',
      `User ${userId} is not one of the students of "${assignment.name}".`,
      { hint: 'Find the right user_id with moodle_list_submissions.' },
    );
  }
  if (error.code === 'userisfilteredout') {
    return new MoodleError(
      'user_action_required',
      `Moodle does not show you user ${userId} among the students of "${assignment.name}".`,
      {
        hint: 'The student may be in a group you may not see or be allocated to another marker, or you may have set a filter on the grading page, which you can clear there in a browser.',
      },
    );
  }
  if (error.kind === 'permission') {
    return new MoodleError(
      'permission',
      `You have no permission to see the work of others in "${assignment.name}": only people who grade it do.`,
      { hint: 'Without user_id you get your own work.', cause: error },
    );
  }
  return error;
}

export interface GradeRow {
  /** Links the grade to what was filled in on a rubric or marking guide. */
  id: number;
  userid: number;
  /** Negative while there is a record, but no grade. */
  grade: string;
  timemodified: number;
}

/**
 * Grades of the latest attempts. Unlike the status, it has those not yet released, but not those of
 * group members without a submission record of their own: see `readGrade`.
 */
export async function readGrades(ctx: ToolContext, assignment: Assignment): Promise<GradeRow[]> {
  const { assignments } = await ctx.read<{ assignments: { grades: GradeRow[] }[] }>(
    'mod_assign_get_grades',
    { assignmentids: [assignment.id] },
  );
  return assignments.flatMap(({ grades }) => grades);
}

export type StoredGrade = Pick<GradeRow, 'id' | 'grade'>;

/** Undefined when there is no grade. Check `isGradeHidden` before relying on that. */
export async function readGrade(
  ctx: ToolContext,
  assignment: Assignment,
  userId: number,
  status: SubmissionStatus,
): Promise<StoredGrade | undefined> {
  const listed = (await readGrades(ctx, assignment)).find((row) => row.userid === userId);
  return listed ?? status.feedback?.grade;
}

/**
 * Whether a grade could be stored without Moodle showing it to anybody over web services. The list
 * of grades leaves out members of a group who have no record of their own, because nobody handed in
 * or they joined later, and the status has grades only once they are in the gradebook.
 */
export function isGradeHidden(
  assignment: Assignment,
  { lastattempt: last }: SubmissionStatus,
  stored: StoredGrade | undefined,
): boolean {
  if (stored || last?.submission || assignment.teamsubmission !== 1) return false;
  return (
    isAnonymous(assignment) ||
    (assignment.markingworkflow === 1 && last?.gradingstatus !== 'released')
  );
}

export function isAnonymous({ blindmarking, revealidentities }: AssignmentRow): boolean {
  return blindmarking === 1 && revealidentities !== 1;
}

export interface UserFlags {
  userid: number;
  extensionduedate: number;
  /** Empty until a marker sets one, and without a marking workflow. */
  workflowstate?: string;
}

export async function readFlags(ctx: ToolContext, assignment: Assignment): Promise<UserFlags[]> {
  const { assignments } = await ctx.read<{ assignments: { userflags: UserFlags[] }[] }>(
    'mod_assign_get_user_flags',
    { assignmentids: [assignment.id] },
  );
  return assignments.flatMap(({ userflags }) => userflags);
}

/** Stored text of an editor, such as `onlinetext`, or the feedback `comments`. */
export function editorOf(
  plugins: Plugin[] | undefined,
  type: string,
): { text: string; format: number } | undefined {
  return plugins?.find((plugin) => plugin.type === type)?.editorfields?.[0];
}

export interface FileInfo {
  name: string;
  url: string;
  size: number;
}

export function filesOf(plugins: Plugin[] | undefined, type: string, area?: string): FileInfo[] {
  const areas = plugins?.find((plugin) => plugin.type === type)?.fileareas ?? [];
  return areas
    .filter((each) => area === undefined || each.area === area)
    .flatMap(({ files }) => files)
    .map((file) => ({ name: file.filename, url: file.fileurl, size: file.filesize }));
}
