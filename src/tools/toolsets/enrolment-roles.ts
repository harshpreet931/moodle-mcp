import { MoodleError } from '../../moodle/types.ts';
import type { Participant } from '../shared/people.ts';
import type { ToolContext } from '../types.ts';

export const LIST_ROLES = 'local_mcpbridge_list_roles';

export interface Role {
  id: number;
  shortName: string;
  /** What people see, known only from the companion plugin. */
  label?: string;
}

/**
 * Role ids differ between sites, and a wrong one could make a student a teacher, so an id is only
 * ever taken from the site or its operator.
 */
export async function resolveRole(
  ctx: ToolContext,
  courseId: number,
  shortName: string,
  participants: Iterable<Participant>,
): Promise<Role> {
  if (ctx.availability(LIST_ROLES).available) return findAssignable(ctx, courseId, shortName);

  const seen = [...participants].flatMap(({ roles = [] }) => roles);
  const known: Record<string, number> = {
    ...Object.fromEntries(seen.map((role) => [role.shortname, role.roleid])),
    ...ctx.roles,
  };
  const id = Object.hasOwn(known, shortName) ? known[shortName] : undefined;
  if (id !== undefined) return { id, shortName };

  const names = Object.keys(known).sort().join(', ') || 'none';
  throw new MoodleError(
    'invalid_arguments',
    `The id of the role "${shortName}" is unknown. Known roles: ${names}.`,
    {
      hint: 'If the role is spelt correctly, the operator can add it to the "roles" setting, e.g. { "student": <id> }, or install the companion plugin local_mcpbridge. An administrator sees the id in the address of the role under Site administration > Users > Define roles. Do not guess it.',
    },
  );
}

async function findAssignable(
  ctx: ToolContext,
  courseId: number,
  shortName: string,
): Promise<Role> {
  const roles = await ctx.read<
    { id: number; shortname: string; name: string; assignable: boolean }[]
  >(LIST_ROLES, { courseid: courseId });
  const assignable = roles.filter((role) => role.assignable);
  const role = assignable.find((each) => each.shortname === shortName);
  if (role) return { id: role.id, shortName, label: role.name };

  const choices = assignable.map(({ shortname, name }) => `${shortname} (${name})`).join(', ');
  const exists = roles.some((each) => each.shortname === shortName);
  throw new MoodleError(
    exists ? 'permission' : 'invalid_arguments',
    exists
      ? `You may not give the role "${shortName}" in this course.`
      : `There is no role with the short name "${shortName}".`,
    { hint: `Roles you may give here: ${choices || 'none'}.` },
  );
}
