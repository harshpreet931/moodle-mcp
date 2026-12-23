import * as z from 'zod/v4';
import { cursor } from '../shared/inputs.ts';
import { plainName } from '../shared/names.ts';
import { page, pageAt, readCursor } from '../shared/page.ts';
import type { Page } from '../shared/page.ts';
import { escapePattern, READ_ACCOUNTS, readAccounts } from '../shared/people.ts';
import { toIso } from '../shared/time.ts';
import type { ToolContext, Toolset } from '../types.ts';
import { readTool } from '../types.ts';

const PAGE_SIZE = 100;

const detail = z
  .enum(['summary', 'full'])
  .default('summary')
  .describe('"full" adds email address and id number, where you may see them');

const contact = {
  username: z.string().optional(),
  email: z.string().optional(),
  idnumber: z.string().optional(),
};

interface MoodleUser {
  id: number;
  fullname: string;
  username?: string;
  email?: string;
  idnumber?: string;
  suspended?: boolean;
}

function shapeContact(user: MoodleUser, level: z.output<typeof detail>) {
  return {
    username: user.username,
    ...(level === 'full' && { email: user.email, idnumber: user.idnumber || undefined }),
  };
}

const suspended = z.literal(true).optional().describe('The account cannot log in');

const participant = z.strictObject({
  id: z.int(),
  name: z.string(),
  roles: z.array(z.string()).describe('Short names'),
  groups: z.array(z.strictObject({ id: z.int(), name: z.string() })).optional(),
  last_visit: z.string().optional().describe('To this course: a time, or "never"'),
  suspended,
  ...contact,
});

interface MoodleParticipant extends MoodleUser {
  roles?: { shortname: string }[];
  groups?: { id: number; name: string }[];
  lastcourseaccess?: number;
}

const listParticipants = readTool({
  name: 'moodle_list_participants',
  title: 'List the participants of a course',
  description:
    'Lists who is in a course, with their roles, groups and last visit, optionally only one role or group. To find one person by name, use moodle_find_users with course_id. People whose enrolment is suspended are included unless you ask for status "active"; "suspended" in the result is about the account instead.',
  input: z.strictObject({
    course_id: z.int().positive(),
    role: z
      .string()
      .min(1)
      .optional()
      .describe(
        'Short name of a role. Usually "student", "editingteacher" (Teacher) or "teacher" (Non-editing teacher)',
      ),
    group_id: z.int().positive().optional().describe('Only members of this group'),
    status: z
      .enum(['active', 'suspended'])
      .optional()
      .describe(
        'Only enrolments in this state, whatever the state of the account; needs permission to review enrolments',
      ),
    detail,
    cursor,
  }),
  output: z.strictObject({
    items: z.array(participant),
    next_cursor: z.string().optional(),
    total: z.int().optional(),
    note: z.string().optional(),
  }),
  requires: ['core_enrol_get_enrolled_users'],
  uses: [READ_ACCOUNTS],
  async run(input, ctx) {
    const offset = readCursor(input.cursor);
    if (input.role === undefined) {
      const users = await readParticipants(input, { from: offset, count: PAGE_SIZE + 1 }, ctx);
      const shown = await withAccounts(ctx, users.slice(0, PAGE_SIZE));
      const rows = shown.map((user) => shapeParticipant(user, input.detail));
      const hasMore = users.length > PAGE_SIZE;
      const found = page(rows, { offset, hasMore }, ctx.maxResultChars);
      if (offset > 0 || rows.length > 0) return found;
      return { ...found, note: input.status === 'suspended' ? NOBODY_SUSPENDED : NOBODY };
    }
    // Moodle cannot filter by role, so everyone has to be read.
    const role = input.role.toLowerCase();
    const users = await readParticipants(input, undefined, ctx);
    const matching = users.filter((user) => rolesOf(user).includes(role));
    const shown = await withAccounts(ctx, matching.slice(offset, offset + PAGE_SIZE));
    const rows = shown.map((user) => shapeParticipant(user, input.detail));
    const hasMore = offset + shown.length < matching.length;
    const at = { offset, hasMore, total: matching.length };
    return {
      ...page(rows, at, ctx.maxResultChars),
      ...(matching.length === 0 && { note: explainNoRole(role, users) }),
    };
  },
});

const NOBODY =
  'Nobody that you can see. In a course with separate groups, Moodle shows you only the members of your own groups.';

const NOBODY_SUSPENDED =
  'No enrolment that you can see is suspended here. An account can be suspended although its enrolment is active: without "status" those are marked as suspended.';

/** The lists of a course say nothing about accounts. */
async function withAccounts<T extends MoodleUser>(ctx: ToolContext, users: T[]): Promise<T[]> {
  const accounts = await readAccounts(
    ctx,
    users.map(({ id }) => id),
  );
  return users.map((user) => ({ ...accounts.get(user.id), ...user }));
}

function explainNoRole(role: string, users: MoodleParticipant[]): string {
  if (users.length === 0) return NOBODY;
  const present = [...new Set(users.flatMap(rolesOf))].sort();
  return `Nobody you can see here has the role "${role}". Roles in use: ${present.join(', ') || 'none'}.`;
}

function rolesOf({ roles = [] }: MoodleParticipant): string[] {
  return roles.map(({ shortname }) => shortname);
}

function readParticipants(
  filter: {
    course_id: number;
    group_id?: number | undefined;
    status?: 'active' | 'suspended' | undefined;
  },
  range: { from: number; count: number } | undefined,
  ctx: ToolContext,
): Promise<MoodleParticipant[]> {
  const options = {
    userfields: 'fullname,username,email,idnumber,roles,groups,lastcourseaccess',
    // The default order, by id, would scatter names over the pages.
    sortby: 'siteorder',
    ...(filter.group_id !== undefined && { groupid: filter.group_id }),
    ...(filter.status && { [`only${filter.status}`]: 1 }),
    ...(range && { limitfrom: range.from, limitnumber: range.count }),
  };
  return ctx.read('core_enrol_get_enrolled_users', {
    courseid: filter.course_id,
    options: Object.entries(options).map(([name, value]) => ({ name, value: String(value) })),
  });
}

function shapeParticipant(user: MoodleParticipant, level: z.output<typeof detail>) {
  const { groups, lastcourseaccess } = user;
  return {
    id: user.id,
    name: user.fullname,
    roles: rolesOf(user),
    ...(groups?.length && {
      groups: groups.map(({ id, name }) => ({ id, name: plainName(name) })),
    }),
    ...(lastcourseaccess !== undefined && { last_visit: toIso(lastcourseaccess) ?? 'never' }),
    ...(user.suspended && { suspended: true as const }),
    ...shapeContact(user, level),
  };
}

const foundUser = z.strictObject({
  id: z.int(),
  name: z.string(),
  suspended,
  ...contact,
});

const findUsers = readTool({
  name: 'moodle_find_users',
  title: 'Find people',
  description:
    'Finds people by name, or by email address, username, id number or user id, and returns the user id other tools need. Give course_id when the person is in a known course: that is faster and works for people who may not search the whole site. When several people match, ask the user which one is meant before changing anything. To list everyone in a course, use moodle_list_participants.',
  input: z.strictObject({
    query: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .describe('Part of a name such as "ada love", an email address, a username or a number'),
    course_id: z
      .int()
      .positive()
      .optional()
      .describe('Search only the participants of this course'),
    detail,
    cursor,
  }),
  output: z.strictObject({
    items: z.array(foundUser),
    next_cursor: z.string().optional(),
    total: z.int().optional(),
    note: z.string().optional(),
  }),
  requires: ['core_user_get_users', 'core_enrol_search_users'],
  uses: [READ_ACCOUNTS],
  async run({ query, course_id: courseId, detail, cursor }, ctx) {
    const offset = readCursor(cursor);
    const found =
      courseId === undefined
        ? await searchSite(query, detail, offset, ctx)
        : await searchCourse(courseId, query, detail, offset, ctx);
    if (found.items.length > 0 || offset > 0) return found;
    return { ...found, note: explainNoMatch(query, courseId) };
  },
});

function explainNoMatch(query: string, courseId: number | undefined): string {
  const spelling = 'Accents can matter: Moodle may not find "Müller" when asked for "Muller".';
  const reason = whyNoMatch(query, courseId);
  return /^[\d\s]+$/.test(query) ? reason : `${reason} ${spelling}`;
}

function whyNoMatch(query: string, courseId: number | undefined): string {
  return courseId === undefined
    ? `Nobody you can see matches "${query}". Moodle shows only people whose profile you may view; try course_id, or a shorter part of the name.`
    : `Nobody you can see in this course matches "${query}". Try a shorter part of the name, or leave out course_id.`;
}

type FoundUsers = Page<z.input<typeof foundUser>>;
type Detail = z.output<typeof detail>;

async function searchCourse(
  courseId: number,
  query: string,
  level: Detail,
  offset: number,
  ctx: ToolContext,
): Promise<FoundUsers> {
  const { page: number, skip } = pageAt(offset, PAGE_SIZE);
  const search = (text: string, pageNumber: number) =>
    ctx.read<MoodleUser[]>('core_enrol_search_users', {
      courseid: courseId,
      search: text,
      searchanywhere: true,
      page: pageNumber,
      perpage: PAGE_SIZE,
    });
  const users = await search(query, number);
  if (users.length === 0 && offset === 0 && /^\d{1,9}$/.test(query)) {
    // Moodle searches a course by name, email address and username only.
    const id = Number(query);
    const name = (await readAccounts(ctx, [id])).get(id)?.fullname;
    if (name !== undefined) users.push(...(await search(name, 0)).filter((user) => user.id === id));
  }
  const shown = await withAccounts(ctx, users.slice(skip));
  const rows = shown.map((user) => shapeUser(user, level));
  return page(rows, { offset, hasMore: users.length === PAGE_SIZE }, ctx.maxResultChars);
}

async function searchSite(
  query: string,
  level: Detail,
  offset: number,
  ctx: ToolContext,
): Promise<FoundUsers> {
  const answers = await Promise.all(
    searchesFor(query).map((criteria) =>
      ctx.read<{ users: MoodleUser[] }>('core_user_get_users', {
        criteria: Object.entries(criteria).map(([key, value]) => ({ key, value })),
      }),
    ),
  );
  const users = new Map(answers.flatMap((answer) => answer.users).map((user) => [user.id, user]));
  const rows = [...users.values()]
    .sort((a, b) => a.fullname.localeCompare(b.fullname) || a.id - b.id)
    .slice(offset)
    .map((user) => shapeUser(user, level));
  return page(rows, { offset, hasMore: false, total: users.size }, ctx.maxResultChars);
}

function shapeUser(user: MoodleUser, level: Detail) {
  return {
    id: user.id,
    name: user.fullname,
    ...(user.suspended && { suspended: true as const }),
    ...shapeContact(user, level),
  };
}

type Criteria = Partial<
  Record<'id' | 'firstname' | 'lastname' | 'username' | 'email' | 'idnumber', string>
>;

/**
 * Moodle has no search by full name, and answers an unknown criterion with every account. Criteria
 * are joined by AND, so each way to read the query is a search of its own.
 */
export function searchesFor(query: string): Criteria[] {
  const words = query.split(/\s+/);
  if (words.length > 1) return nameSearches(words);
  // Moodle deletes characters no username has, which could turn the query into somebody else's.
  const username = query.toLowerCase();
  const isUsername = /^[a-z0-9._@-]+$/.test(username);
  return [
    ...(query.includes('@') ? [{ email: contains(query) }] : nameSearches(words)),
    ...(isUsername ? [{ username }] : []),
    { idnumber: query },
    ...(/^\d{1,18}$/.test(query) ? [{ id: query }] : []),
  ];
}

/** Every split of the words into first and last name, in either order. */
function nameSearches(words: string[]): Criteria[] {
  const all = contains(words.join(' '));
  const splits = words.slice(1).flatMap((_, index) => {
    const start = contains(words.slice(0, index + 1).join(' '));
    const end = contains(words.slice(index + 1).join(' '));
    return [
      { firstname: start, lastname: end },
      { firstname: end, lastname: start },
    ];
  });
  return [{ firstname: all }, { lastname: all }, ...splits];
}

function contains(text: string): string {
  return `%${escapePattern(text)}%`;
}

export const toolset: Toolset = {
  name: 'people',
  description: 'Participants and people search',
  default: true,
  tools: [listParticipants, findUsers],
};
