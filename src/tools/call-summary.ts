import type { FunctionSpec } from '../catalog/types.ts';
import { MoodleError } from '../moodle/types.ts';
import { collectIds } from '../policy/audit.ts';
import { riskOf } from '../policy/policy.ts';
import { plainName } from './shared/names.ts';
import { findPeople } from './shared/people.ts';
import type { ToolContext } from './types.ts';

type Names = Map<number, string | undefined>;

interface Lookup {
  /** Heads the list of names. */
  title: string;
  fn: string;
  read(ctx: ToolContext, ids: number[]): Promise<Names>;
}

const COURSES: Lookup = {
  title: 'Courses',
  fn: 'core_course_get_courses_by_field',
  async read(ctx, ids) {
    const args = { field: 'ids', value: ids.join(',') };
    const { courses } = await ctx.read<{ courses: { id: number; fullname: string }[] }>(
      this.fn,
      args,
    );
    return new Map(courses.map(({ id, fullname }) => [id, fullname]));
  },
};

const PEOPLE: Lookup = {
  title: 'People',
  fn: 'core_user_get_users_by_field',
  async read(ctx, ids) {
    return new Map((await findPeople(ctx, ids)).map(({ id, name }) => [id, name]));
  },
};

const ACTIVITIES: Lookup = {
  title: 'Activities',
  fn: 'core_course_get_course_module',
  async read(ctx, ids) {
    const read = (cmid: number) => ctx.read<{ cm: { name: string } }>(this.fn, { cmid });
    return new Map(
      await Promise.all(ids.map(async (id) => [id, (await read(id)).cm.name] as const)),
    );
  },
};

const COHORTS = named('Cohorts', 'core_cohort_get_cohorts', (ids) => ({ cohortids: ids }));
const GROUPS = named('Groups', 'core_group_get_groups', (ids) => ({ groupids: ids }));
const CATEGORIES = named('Course categories', 'core_course_get_categories', (ids) => ({
  criteria: [{ key: 'ids', value: ids.join(',') }],
  addsubcategories: false,
}));

/** For functions that answer with a list of things that have a name. */
function named(title: string, fn: string, toArguments: (ids: number[]) => object): Lookup {
  return {
    title,
    fn,
    async read(ctx, ids) {
      const found = await ctx.read<{ id: number; name: string }[]>(fn, { ...toArguments(ids) });
      return new Map(found.map(({ id, name }) => [id, name]));
    },
  };
}

/** By argument, or by function and argument where the name alone means different things. */
const LOOKUPS: Record<string, Lookup> = {
  courseid: COURSES,
  courseids: COURSES,
  userid: PEOPLE,
  userids: PEOPLE,
  touserid: PEOPLE,
  cmid: ACTIVITIES,
  cmids: ACTIVITIES,
  cohortid: COHORTS,
  cohortids: COHORTS,
  groupid: GROUPS,
  groupids: GROUPS,
  'core_course_delete_categories.id': CATEGORIES,
  'core_course_edit_module.id': ACTIVITIES,
  'core_course_update_courses.id': COURSES,
  'core_user_update_users.id': PEOPLE,
};

/** What Moodle's own descriptions leave out. */
const CONSEQUENCES: Record<string, string> = {
  core_cohort_delete_cohorts:
    'People enrolled through a cohort can lose their courses, with their grades there.',
  core_course_delete_categories:
    'With "recursive", all courses in a category are deleted with their submissions and grades.',
  core_course_delete_courses:
    'Everything in a course is lost, with all submissions and grades. Assignment extensions stay behind in the calendars of students, which Moodle then fails to read; deleting the assignments first avoids that.',
  core_course_delete_modules: 'All work and grades of students in these activities are lost.',
  core_user_delete_users:
    'These people can no longer log in and leave all their courses. Moodle cannot restore them.',
};

/** For the person who approves a raw call: names instead of bare ids, and what is lost. */
export async function describeCall(
  spec: FunctionSpec,
  args: Record<string, unknown>,
  ctx: ToolContext,
): Promise<string> {
  const purpose = `Call the Moodle function ${spec.name} (${spec.description.replace(/\.$/, '')}).`;
  if (riskOf(spec, args) === 'read') return purpose;

  const ids = Object.entries(collectIds(args, Number.POSITIVE_INFINITY));
  const names = await Promise.all(
    ids.map(([argument, found]) => describeIds(ctx, spec.name, argument, [...new Set(found)])),
  );
  const unknown = ids.filter((_, i) => names[i] === undefined);
  return [
    purpose,
    ...names,
    ...(unknown.length > 0 ? [`Not looked up, so check them: ${listIds(unknown)}.`] : []),
    CONSEQUENCES[spec.name],
  ]
    .filter((line) => line !== undefined)
    .join(' ');
}

/** Undefined when there is no way to look the names up. */
async function describeIds(
  ctx: ToolContext,
  fn: string,
  argument: string,
  ids: number[],
): Promise<string | undefined> {
  const lookup = LOOKUPS[`${fn}.${argument}`] ?? LOOKUPS[argument];
  if (!lookup || !ctx.availability(lookup.fn).available) return undefined;
  try {
    const names = await lookup.read(ctx, ids);
    return `${lookup.title}: ${ids.map((id) => describeId(id, names.get(id))).join(', ')}.`;
  } catch (error) {
    if (error instanceof MoodleError) return undefined;
    throw error;
  }
}

function describeId(id: number, name: string | undefined): string {
  return name === undefined ? `${id} (name not found)` : `"${plainName(name)}" (${id})`;
}

function listIds(ids: [string, number[]][]): string {
  return ids.map(([argument, found]) => `${argument} ${found.join(', ')}`).join('; ');
}
