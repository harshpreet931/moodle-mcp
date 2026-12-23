import * as z from 'zod/v4';
import { MoodleError } from '../../moodle/types.ts';
import type { ToolContext } from '../types.ts';

/** Input of tools that change something for several people at once. */
export const userIds = z
  .array(z.int().positive())
  .min(1)
  .max(100)
  .transform((ids) => [...new Set(ids)]);

export const person = z.strictObject({
  id: z.int(),
  name: z.string().optional().describe('Absent when Moodle does not show you this person'),
});

export type Person = z.output<typeof person>;

/** Looks people up by id. Moodle leaves out those the caller may not see, so names can be absent. */
export async function findPeople(ctx: ToolContext, ids: number[]): Promise<Person[]> {
  if (ids.length === 0) return [];
  const users = await ctx.read<{ id: number; fullname: string }[]>('core_user_get_users_by_field', {
    field: 'id',
    values: ids.map(String),
  });
  const names = new Map(users.map((user) => [user.id, user.fullname]));
  return ids.map((id) => ({ id, name: names.get(id) }));
}

/** For searches by pattern, such as core_user_get_users: the text itself, without wildcards. */
export function escapePattern(text: string): string {
  return text.replaceAll(/[\\%_]/g, String.raw`\$&`);
}

export interface Account {
  id: number;
  fullname: string;
  /** Only for administrators. */
  username?: string;
  suspended?: boolean;
}

/** What `readAccounts` needs, for `uses`. */
export const READ_ACCOUNTS = 'core_user_get_users_by_field';

/** What the lists of a course leave out: usernames, and which accounts cannot log in. */
export async function readAccounts(ctx: ToolContext, ids: number[]): Promise<Map<number, Account>> {
  if (ids.length === 0 || !ctx.availability(READ_ACCOUNTS).available) return new Map();
  const accounts = await ctx.read<Account[]>(READ_ACCOUNTS, {
    field: 'id',
    values: ids.map(String),
  });
  return new Map(accounts.map((account) => [account.id, account]));
}

/** Replaces user ids by people in a list of members by group. */
export async function nameMembers(
  ctx: ToolContext,
  members: Map<number, number[]>,
): Promise<Map<number, Person[]>> {
  const people = await findPeople(ctx, [...new Set([...members.values()].flat())]);
  const byId = new Map(people.map((each) => [each.id, each]));
  return new Map(
    [...members].map(([id, userIds]) => [
      id,
      userIds.map((userId) => byId.get(userId) ?? { id: userId }),
    ]),
  );
}

/**
 * For plans: a person who approves must be able to tell namesakes apart, and see when a name could
 * not be checked.
 */
export function listPeople(people: Person[]): string {
  return people.map(describePerson).join(', ');
}

export function describePerson({ id, name }: Person): string {
  return name === undefined ? `user ${id} (name not visible to you)` : `${name} (id ${id})`;
}

export interface Participant {
  id: number;
  fullname: string;
  roles?: { roleid: number; shortname: string }[];
}

/** Everyone enrolled in a course, by user id, including people whose enrolment is suspended. */
export async function readParticipants(
  ctx: ToolContext,
  courseId: number,
): Promise<Map<number, Participant>> {
  const users = await ctx.read<Participant[]>('core_enrol_get_enrolled_users', {
    courseid: courseId,
    options: [{ name: 'userfields', value: 'fullname,roles' }],
  });
  return new Map(users.map((user) => [user.id, user]));
}

/** Refuses a change that Moodle would ignore or reject for some of the people named. */
export function requireAll(
  wanted: Person[],
  present: { has(id: number): boolean },
  problem: string,
  hint: string,
): void {
  const missing = wanted.filter(({ id }) => !present.has(id));
  if (missing.length === 0) return;
  throw new MoodleError('invalid_arguments', `${problem}: ${listPeople(missing)}.`, { hint });
}
