import { MoodleError } from '../../moodle/types.ts';
import type { CriteriaScheme, Criterion, Filling } from './assignments-scheme.ts';
import { describeCriteria } from './assignments-scheme.ts';

export interface CriterionInput {
  criterion_id: number;
  level_id?: number | undefined;
  score?: number | undefined;
  remark?: string | undefined;
}

/**
 * A complete rubric or guide: the choices given, and the current ones for the other criteria.
 * Complete because Moodle removes what is left out and then computes a lower grade. `current` is
 * undefined when there are choices that Moodle does not show.
 */
export function fillCriteria(
  scheme: CriteriaScheme,
  given: CriterionInput[],
  current: Filling[] | undefined,
): Filling[] {
  const unknown = given.find(
    (input) => !scheme.criteria.some(({ id }) => id === input.criterion_id),
  );
  if (unknown) throw wrongCriteria(scheme, `There is no criterion ${unknown.criterion_id}.`);

  const byId = new Map(given.map((input) => [input.criterion_id, input]));
  if (byId.size < given.length) throw wrongCriteria(scheme, 'A criterion is given twice.');

  return scheme.criteria.map((criterion) => {
    const input = byId.get(criterion.id);
    const existing = current?.find(({ criterionid }) => criterionid === criterion.id);
    if (!input && !existing) {
      throw wrongCriteria(
        scheme,
        current
          ? `Criterion ${criterion.id} "${criterion.description}" is missing.`
          : 'Moodle does not show you the current choices, so all criteria have to be given again.',
      );
    }
    const problem = input && problemOf(criterion, input);
    if (problem) throw wrongCriteria(scheme, `Criterion ${criterion.id}: ${problem}.`);
    return {
      criterionid: criterion.id,
      ...(criterion.levels
        ? { levelid: input?.level_id ?? existing?.levelid }
        : { score: input?.score ?? existing?.score }),
      // Moodle keeps a remark that is left out. Unlike feedback, it is stored as plain text.
      ...(input?.remark !== undefined && { remark: input.remark }),
    } as Filling;
  });
}

function problemOf(criterion: Criterion, input: CriterionInput): string | undefined {
  const { levels, maxScore = 0 } = criterion;
  if (levels) {
    const known = levels.some(({ id }) => id === input.level_id);
    return known ? undefined : 'choose one of its levels with level_id';
  }
  const { score } = input;
  const fits = score !== undefined && score >= 0 && score <= maxScore;
  return fits ? undefined : `give a score from 0 to ${maxScore}`;
}

export function wrongCriteria(scheme: CriteriaScheme, problem: string): MoodleError {
  return new MoodleError('invalid_arguments', problem, {
    hint: `This assignment is graded with a ${nameOf(scheme)}: give "criteria" instead of "grade". ${describeCriteria(scheme)}`,
  });
}

function nameOf({ method }: CriteriaScheme): string {
  return method === 'rubric' ? 'rubric' : 'marking guide';
}

export function describeFillings({ criteria }: CriteriaScheme, fillings: Filling[]): string {
  return criteria
    .map((criterion) => {
      const filling = fillings.find(({ criterionid }) => criterionid === criterion.id);
      const level = criterion.levels?.find(({ id }) => id === filling?.levelid);
      const choice = level
        ? `"${level.description}" (${level.score})`
        : `${filling?.score} of ${criterion.maxScore}`;
      const remark = filling?.remark ? `, remark "${filling.remark}"` : '';
      return `${criterion.description}: ${choice}${remark}`;
    })
    .join('; ');
}

export function toAdvancedGrading({ method }: CriteriaScheme, fillings: Filling[]) {
  return {
    [method]: {
      criteria: fillings.map((filling) => ({
        criterionid: filling.criterionid,
        fillings: [filling],
      })),
    },
  };
}
