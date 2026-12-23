import { MoodleError } from '../../moodle/types.ts';
import type { ToolContext } from '../types.ts';
import { plainName } from './names.ts';

export interface ResolvedModule {
  cmid: number;
  /** The id that functions such as mod_assign_* call assignmentid. Never shown to agents. */
  instance: number;
  courseId: number;
  modname: string;
  name: string;
}

/** Where Moodle's internal name is not the word people use. */
const KINDS: Record<string, string> = {
  assign: 'assignment',
  data: 'database',
  imscp: 'IMS content package',
  label: 'text area',
  lti: 'external tool',
  qbank: 'question bank',
  resource: 'file',
  scorm: 'SCORM package',
  url: 'link',
};

/** The kind of an activity in words, such as "assignment" for assign. */
export function kindOf(modname: string): string {
  return KINDS[modname] ?? modname;
}

export function withArticle(kind: string): string {
  return `${/^[aeio]/i.test(kind) ? 'an' : 'a'} ${kind}`;
}

export interface CourseModule {
  id: number;
  course: number;
  instance: number;
  modname: string;
  name: string;
  /** Absent on sites that do not give it. */
  intro?: string;
  completion: number;
}

/** Needs core_course_get_course_module. */
export async function readModule(ctx: ToolContext, cmid: number): Promise<CourseModule> {
  try {
    const { cm } = await ctx.read<{ cm: CourseModule }>('core_course_get_course_module', { cmid });
    return cm;
  } catch (error) {
    if (!(error instanceof MoodleError) || error.kind !== 'not_found') throw error;
    throw new MoodleError('not_found', `There is no activity with cmid ${cmid}.`, {
      hint: 'Find the right cmid with moodle_get_course.',
      cause: error,
    });
  }
}

/**
 * Tools identify activities only by cmid, the number in every activity URL. Moodle functions want
 * the instance id instead; both are small integers, so a mix-up would hit the wrong activity.
 */
export async function resolveModule(
  ctx: ToolContext,
  cmid: number,
  expected?: string,
): Promise<ResolvedModule> {
  const cm = await readModule(ctx, cmid);
  if (expected && cm.modname !== expected) {
    const [actual, wanted] = [cm.modname, expected].map((each) => withArticle(kindOf(each)));
    throw new MoodleError(
      'invalid_arguments',
      // Without its name: Moodle also gives that of an activity which is hidden from the caller.
      `cmid ${cmid} is ${actual}, not ${wanted}.`,
      {
        hint: 'Use moodle_get_course to find the cmid of the right activity.',
      },
    );
  }
  return {
    cmid,
    instance: cm.instance,
    courseId: cm.course,
    modname: cm.modname,
    name: plainName(cm.name),
  };
}
