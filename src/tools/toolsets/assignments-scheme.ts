import { MoodleError } from '../../moodle/types.ts';
import { plainName } from '../shared/names.ts';
import { toMarkdown } from '../shared/text.ts';
import type { ToolContext } from '../types.ts';
import type { Assignment, AssignmentRow, Feedback } from './assignments-moodle.ts';

export interface Level {
  id: number;
  score: number;
  description: string;
}

export interface Criterion {
  id: number;
  description: string;
  /** Rubric only: one is chosen. */
  levels?: Level[];
  /** Marking guide only: a score from 0 to this is given. */
  maxScore?: number;
}

export type Scheme =
  | { method: 'none' }
  | { method: 'points'; max: number }
  | { method: 'scale'; options: string[] }
  | { method: 'rubric' | 'guide'; definitionId: number; criteria: Criterion[] }
  /** Uses a rubric or guide whose criteria Moodle does not show to this user. */
  | { method: 'hidden' };

export type CriteriaScheme = Extract<Scheme, { criteria: Criterion[] }>;

interface Definition {
  id: number;
  method: string;
  status: number;
  rubric?: {
    rubric_criteria: {
      id: number;
      description: string;
      levels: { id: number; score: number; definition: string }[];
    }[];
  };
  guide?: {
    guide_criteria: { id: number; shortname: string; description: string; maxscore: number }[];
  };
}

/** What `readScheme` needs, for `requires`. */
export const READ_SCHEME = ['core_grading_get_definitions', 'core_competency_get_scale_values'];

const DEFINITION_READY = 20;

/** How the assignment is graded. A grade in the wrong form is ignored or wipes the current one. */
export async function readScheme(ctx: ToolContext, assignment: Assignment): Promise<Scheme> {
  const { areas, warnings } = await ctx.read<{
    areas: { activemethod: string | null; definitions: Definition[] }[];
    warnings: unknown[];
  }>('core_grading_get_definitions', { cmids: [assignment.cmid], areaname: 'submissions' });
  const [area] = areas;
  if (area?.activemethod) {
    const definition = area.definitions.find(({ method }) => method === area.activemethod);
    if (!definition && warnings.length > 0) return { method: 'hidden' };
    const criteria = definition?.status === DEFINITION_READY && criteriaOf(definition);
    if (criteria) return criteria;
    // Without a finished form Moodle falls back to simple grading, and so do we.
  }
  return simpleScheme(ctx, assignment);
}

async function simpleScheme(ctx: ToolContext, { grade }: AssignmentRow): Promise<Scheme> {
  if (grade === 0) return { method: 'none' };
  if (grade > 0) return { method: 'points', max: grade };
  const items = await ctx.read<{ name: string }[]>('core_competency_get_scale_values', {
    scaleid: -grade,
  });
  return { method: 'scale', options: items.map(({ name }) => plainName(name)) };
}

function criteriaOf({ id, rubric, guide }: Definition): CriteriaScheme | undefined {
  if (rubric) {
    const criteria = rubric.rubric_criteria.map((criterion) => ({
      id: criterion.id,
      description: toMarkdown(criterion.description),
      levels: criterion.levels.map((level) => ({
        id: level.id,
        score: level.score,
        description: toMarkdown(level.definition),
      })),
    }));
    return { method: 'rubric', definitionId: id, criteria };
  }
  if (guide) {
    const criteria = guide.guide_criteria.map((criterion) => ({
      id: criterion.id,
      description: [plainName(criterion.shortname), toMarkdown(criterion.description)]
        .filter(Boolean)
        .join(': '),
      maxScore: criterion.maxscore,
    }));
    return { method: 'guide', definitionId: id, criteria };
  }
  return undefined;
}

/** For errors: everything needed to give the grade in the right form. */
export function describeCriteria({ criteria }: CriteriaScheme): string {
  return criteria
    .map(({ id, description, levels, maxScore }) => {
      const choices = levels
        ?.map((level) => `level_id ${level.id} = ${level.score} "${level.description}"`)
        .join(', ');
      return `criterion_id ${id} "${description}": ${choices ?? `score 0 to ${maxScore}`}`;
    })
    .join('; ');
}

/** Moodle's stored grade as a person reads it; undefined when there is none. */
export function describeGrade(
  scheme: Scheme,
  assignment: AssignmentRow,
  stored: string | undefined,
): string | undefined {
  const value = Number(stored ?? -1);
  if (value < 0 || scheme.method === 'none') return undefined;
  if (scheme.method === 'scale') return scheme.options[value - 1];
  return assignment.grade > 0 ? `${value} / ${assignment.grade}` : String(value);
}

/**
 * The grade in the gradebook, if it is another one than was given for the work: after a change by
 * hand or a penalty. Undefined when they agree or cannot be compared, such as letters with points.
 */
export function gradebookGrade(
  scheme: Scheme,
  given: string | undefined,
  { gradefordisplay }: Pick<Feedback, 'gradefordisplay'>,
): string | undefined {
  const shown = toMarkdown(gradefordisplay);
  if (!given || !shown) return undefined;
  if (scheme.method === 'scale') return shown === given ? undefined : shown;
  const [, digits = '', decimals = ''] = /(\d+)(?:[.,](\d+))?/.exec(shown) ?? [];
  if (!digits) return undefined;
  const difference = Math.abs(Number(`${digits}.${decimals}`) - Number.parseFloat(given));
  // The gradebook rounds to the decimals it shows.
  return difference > 0.51 * 10 ** -decimals.length ? shown : undefined;
}

export interface Filling {
  criterionid: number;
  levelid?: number;
  score?: number;
  remark?: string;
}

/**
 * What was filled in for a grade. Undefined when Moodle does not show it: it takes the right to
 * manage grading forms, which non-editing teachers and students lack.
 */
export async function readFillings(
  ctx: ToolContext,
  { definitionId, method }: CriteriaScheme,
  gradeId: number,
): Promise<Filling[] | undefined> {
  if (!ctx.availability('core_grading_get_gradingform_instances').available) return undefined;
  try {
    const { instances } = await ctx.read<{
      instances: {
        itemid: number;
        rubric?: { criteria: Filling[] };
        guide?: { criteria: Filling[] };
      }[];
    }>('core_grading_get_gradingform_instances', { definitionid: definitionId }, { text: 'edit' });
    return instances.find(({ itemid }) => itemid === gradeId)?.[method]?.criteria ?? [];
  } catch (error) {
    if (error instanceof MoodleError && error.kind === 'permission') return undefined;
    throw error;
  }
}
