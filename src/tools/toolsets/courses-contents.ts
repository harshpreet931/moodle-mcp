import * as z from 'zod/v4';
import { COMPLETION_STATES, unmetConditions } from '../shared/completion.ts';
import type { CompletionRule } from '../shared/completion.ts';
import { toMarkdown } from '../shared/text.ts';
import { toIso } from '../shared/time.ts';
import type { ToolContext } from '../types.ts';

export interface MoodleFile {
  type: string;
  filename: string;
  filepath: string | null;
  filesize: number;
  fileurl: string | null;
  mimetype?: string;
  /** For books, the table of contents as JSON. */
  content?: string;
}

export interface MoodleModule {
  id: number;
  name: string;
  modname: string;
  url?: string;
  visible?: number;
  visibleoncoursepage?: number;
  uservisible?: boolean;
  availabilityinfo?: string;
  dates?: { label: string; timestamp: number; dataid?: string }[];
  completiondata?: {
    state: number;
    isautomatic: boolean;
    istrackeduser: boolean;
    details: CompletionRule[];
  };
  /** The text of a text area; for others only if the course page shows it. */
  description?: string;
  customdata?: string;
  contents?: MoodleFile[];
}

export interface MoodleSection {
  id: number;
  section: number;
  name: string;
  summary: string;
  visible?: number;
  uservisible?: boolean;
  availabilityinfo?: string;
  modules: MoodleModule[];
}

export function readContents(
  ctx: ToolContext,
  courseId: number,
  options: Record<string, number>,
): Promise<MoodleSection[]> {
  return ctx.read('core_course_get_contents', {
    courseid: courseId,
    options: Object.entries(options).map(([name, value]) => ({ name, value: String(value) })),
  });
}

/** Whether people can get at a section or an activity. */
export const access = {
  hidden: z.literal(true).optional().describe('Hidden from students'),
  locked: z.literal(true).optional().describe('You cannot open it now'),
  restriction: z.string().optional().describe('Who can open it, or when'),
};

export const activityState = {
  ...access,
  unlisted: z
    .literal(true)
    .optional()
    .describe('Students can open it by its link but do not see it on the course page'),
  dates: z
    .record(z.string(), z.string())
    .optional()
    .describe('By the name of the setting, such as duedate or timeclose'),
  completion: z
    .strictObject({
      tracking: z.enum(['manual', 'automatic']).describe('Manual: ticked by the student'),
      status: z.enum(COMPLETION_STATES).optional(),
      still_to_do: z.array(z.string()).optional().describe('What you still have to do'),
    })
    .optional()
    .describe('Absent when completion is not tracked. The status is your own'),
};

export function shapeAccess(from: MoodleSection | MoodleModule) {
  return {
    ...(from.visible === 0 && { hidden: true as const }),
    ...(from.uservisible === false && { locked: true as const }),
    ...(from.availabilityinfo && { restriction: toMarkdown(from.availabilityinfo) }),
  };
}

export function shapeState(module: MoodleModule) {
  const unlisted = module.visible !== 0 && module.visibleoncoursepage === 0;
  return {
    ...shapeAccess(module),
    ...(unlisted && { unlisted: true as const }),
    ...(module.dates?.length && { dates: shapeDates(module.dates) }),
    ...(module.completiondata && { completion: shapeCompletion(module.completiondata) }),
  };
}

function shapeDates(dates: NonNullable<MoodleModule['dates']>): Record<string, string> {
  return Object.fromEntries(
    dates.map(({ dataid, label, timestamp }) => [dataid ?? label, toIso(timestamp) ?? '']),
  );
}

function shapeCompletion(from: NonNullable<MoodleModule['completiondata']>) {
  const tracking = from.isautomatic ? ('automatic' as const) : ('manual' as const);
  if (!from.istrackeduser) return { tracking };
  const missing = unmetConditions(from.details);
  return {
    tracking,
    status: COMPLETION_STATES[from.state],
    ...(missing.length > 0 && { still_to_do: missing }),
  };
}
