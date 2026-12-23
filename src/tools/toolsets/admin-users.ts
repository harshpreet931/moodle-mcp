import * as z from 'zod/v4';
import { MoodleError } from '../../moodle/types.ts';
import { COUNTRIES } from '../shared/countries.ts';
import { newName } from '../shared/new-name.ts';
import { escapePattern } from '../shared/people.ts';
import type { ToolContext } from '../types.ts';
import { writeTool } from '../types.ts';
import { argumentsOf, changedSettings, describeChanges } from './admin-changes.ts';

interface MoodleUser {
  id: number;
  username?: string;
  firstname?: string;
  lastname?: string;
  fullname: string;
  email?: string;
  idnumber?: string;
  institution?: string;
  department?: string;
  city?: string;
  country?: string;
  suspended?: boolean;
}

const username = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .lowercase('Usernames must be lower case')
  .regex(/^[a-z0-9._@-]*$/i, 'Usernames take only the letters a to z, digits and . _ - @');
const country = z
  .string()
  .refine((code) => COUNTRIES.has(code), {
    error: ({ input }) =>
      `${JSON.stringify(input)} is not an ISO 3166 country code, such as IN or, for the United Kingdom, GB`,
  })
  .describe('Two-letter ISO 3166 code, e.g. IN or GB');

const SEARCH = 'core_user_get_users';

const account = z.strictObject({ id: z.int(), username: z.string(), name: z.string() });

export const createUser = writeTool({
  name: 'moodle_create_user',
  title: 'Create a user account',
  risk: 'write',
  description:
    'Creates an account for a person who will log in with a username and password. Moodle makes the password and emails it to them; they must change it at the first login. You cannot choose or see it. The person is in no course until you use moodle_enrol_user.',
  input: z.strictObject({
    username: username.describe('Lower case and unique; what the person logs in with'),
    first_name: newName(100),
    last_name: newName(100),
    email: z.email().describe('Must be real: the password is sent there'),
    institution: z.string().max(255).optional(),
    department: z.string().max(255).optional(),
    city: z.string().max(120).optional(),
    country: country.optional(),
    id_number: z.string().max(255).optional().describe("The institution's own id for the person"),
  }),
  output: z.strictObject({ user: account, note: z.string() }),
  requires: ['core_user_create_users', 'core_user_get_users_by_field'],
  uses: [SEARCH],
  async plan(input, ctx) {
    await requireUnused(ctx, 'username', input.username);
    await requireUnused(ctx, 'email', input.email);
    return {
      summary: `Create an account for ${input.first_name} ${input.last_name} with the username "${input.username}". Moodle sends an email with a new password to ${input.email}.`,
      calls: [
        {
          fn: 'core_user_create_users',
          args: {
            users: [
              {
                createpassword: true,
                username: input.username,
                firstname: input.first_name,
                lastname: input.last_name,
                email: input.email,
                institution: input.institution,
                department: input.department,
                city: input.city,
                country: input.country,
                idnumber: input.id_number,
              },
            ],
          },
        },
      ],
    };
  },
  async report([created], input) {
    const [{ id, username: name }] = created as [{ id: number; username: string }];
    return {
      user: { id, username: name, name: `${input.first_name} ${input.last_name}` },
      note: 'Moodle was asked to email the password; it does not report whether the email arrived.',
    };
  },
});

/** Moodle refuses a second account of the same name or address without saying why. */
async function requireUnused(
  ctx: ToolContext,
  field: 'username' | 'email',
  value: string,
  exceptFor?: number,
): Promise<void> {
  const owners =
    field === 'email' ? await readByEmail(ctx, value) : await readUsers(ctx, field, value);
  const owner = owners.find(({ id }) => id !== exceptFor);
  if (!owner) return;
  throw new MoodleError(
    'invalid_arguments',
    `The ${field} "${value}" belongs to ${owner.fullname} (id ${owner.id}).`,
    { hint: 'If this is the same person, use the existing account.' },
  );
}

/** For Moodle "Ann@example.com" is the address of ann@example.com, but only this search says so. */
async function readByEmail(ctx: ToolContext, email: string): Promise<MoodleUser[]> {
  if (!ctx.availability(SEARCH).available) return readUsers(ctx, 'email', email);
  const { users } = await ctx.read<{ users: MoodleUser[] }>(SEARCH, {
    criteria: [{ key: 'email', value: escapePattern(email) }],
  });
  return users;
}

export const updateUser = writeTool({
  name: 'moodle_update_user',
  title: 'Change a user account',
  risk: 'write',
  description:
    "Changes details of someone's account, or suspends it so that they cannot log in, or lifts a suspension. What you leave out stays as it is. It cannot set passwords: the person can reset theirs on the login page. To stop access to a single course, use moodle_unenrol_user. The person is not told.",
  input: z.strictObject({
    user_id: z.int().positive().describe('From moodle_find_users'),
    suspended: z.boolean().optional().describe('true logs the person out and blocks their login'),
    username: username.optional(),
    first_name: newName(100).optional(),
    last_name: newName(100).optional(),
    email: z.email().optional(),
    institution: z.string().max(255).optional().describe('"" clears it'),
    department: z.string().max(255).optional().describe('"" clears it'),
    city: z.string().max(120).optional().describe('"" clears it'),
    country: country.optional(),
    id_number: z
      .string()
      .max(255)
      .optional()
      .describe(`The institution's own id for the person; "" clears it`),
  }),
  output: z.strictObject({
    user: z.strictObject({
      id: z.int(),
      name: z.string(),
      username: z.string().optional(),
      suspended: z.boolean().optional(),
    }),
  }),
  requires: ['core_user_update_users', 'core_user_get_users_by_field'],
  uses: [SEARCH],
  async plan(input, ctx) {
    const user = await readUser(ctx, input.user_id);
    if (input.suspended && user.id === ctx.site.userId) {
      throw new MoodleError(
        'invalid_arguments',
        'This is the account you act as. Suspending it would lock this server out.',
      );
    }
    const changes = changedSettings([
      {
        label: 'suspended',
        arg: 'suspended',
        from: user.suspended,
        to: input.suspended,
        show: (value) => (value ? 'yes' : 'no'),
      },
      { label: 'username', arg: 'username', from: user.username, to: input.username },
      { label: 'first name', arg: 'firstname', from: user.firstname, to: input.first_name },
      { label: 'last name', arg: 'lastname', from: user.lastname, to: input.last_name },
      { label: 'email', arg: 'email', from: user.email, to: input.email },
      { label: 'institution', arg: 'institution', from: user.institution, to: input.institution },
      { label: 'department', arg: 'department', from: user.department, to: input.department },
      { label: 'city', arg: 'city', from: user.city, to: input.city },
      { label: 'country', arg: 'country', from: user.country, to: input.country },
      { label: 'ID number', arg: 'idnumber', from: user.idnumber, to: input.id_number },
    ]);
    for (const { arg, to } of changes) {
      if (arg === 'username' || arg === 'email') await requireUnused(ctx, arg, String(to), user.id);
    }
    const who = user.username ? `${user.fullname} (${user.username})` : user.fullname;
    if (changes.length === 0) {
      return { summary: `The account of ${who} already has these values.`, calls: [] };
    }
    const blocked = changes.some(({ arg, to }) => arg === 'suspended' && to === true);
    return {
      summary: [
        `Change the account of ${who}: ${describeChanges(changes)}.`,
        ...(blocked ? ['They are logged out at once and cannot log in again.'] : []),
      ].join(' '),
      calls: [
        {
          fn: 'core_user_update_users',
          args: { users: [{ id: user.id, ...argumentsOf(changes) }] },
        },
      ],
    };
  },
  async report(_results, input, ctx) {
    const { id, fullname, username: name, suspended } = await readUser(ctx, input.user_id);
    return { user: { id, name: fullname, username: name, suspended } };
  },
});

async function readUser(ctx: ToolContext, id: number): Promise<MoodleUser> {
  const [user] = await readUsers(ctx, 'id', String(id));
  if (user) return user;
  throw new MoodleError('not_found', `There is no user ${id} that you can see.`, {
    hint: 'Find the id with moodle_find_users.',
  });
}

function readUsers(ctx: ToolContext, field: string, value: string): Promise<MoodleUser[]> {
  return ctx.read('core_user_get_users_by_field', { field, values: [value] }, { text: 'edit' });
}
