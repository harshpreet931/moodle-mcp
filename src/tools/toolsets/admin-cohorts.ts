import * as z from 'zod/v4';
import { MoodleError } from '../../moodle/types.ts';
import { cursor } from '../shared/inputs.ts';
import { plainName } from '../shared/names.ts';
import { page, pageAt, readCursor } from '../shared/page.ts';
import {
  findPeople,
  listPeople,
  nameMembers,
  person,
  requireAll,
  userIds,
} from '../shared/people.ts';
import { toMarkdown } from '../shared/text.ts';
import type { ToolContext } from '../types.ts';
import { readTool, writeTool } from '../types.ts';
import { nameCategory } from './admin-courses.ts';

const PAGE_SIZE = 25;
const CATEGORIES = 'core_course_get_categories';

interface MoodleCohort {
  id: number;
  name: string;
  description: string;
  visible?: boolean;
}

const cohort = z.strictObject({ id: z.int(), name: z.string() });

const memberInput = z.strictObject({
  cohort_id: z.int().positive().describe('From moodle_list_cohorts'),
  user_ids: userIds.describe('One or more people'),
});

export const listCohorts = readTool({
  name: 'moodle_list_cohorts',
  title: 'List cohorts',
  description:
    'Lists cohorts, the site-wide or category-wide sets of people used to enrol many at once, with the number of members, and their names with include_members. For the groups inside one course, use moodle_list_groups.',
  input: z.strictObject({
    query: z.string().default('').describe('Text in the name, ID number or description'),
    category_id: z
      .int()
      .positive()
      .optional()
      .describe('Only cohorts of this category; left out, all cohorts of the site'),
    include_members: z.boolean().default(false).describe('Also name the members of each cohort'),
    cursor,
  }),
  output: z.strictObject({
    items: z.array(
      z.strictObject({
        ...cohort.shape,
        description: z.string().optional(),
        hidden: z.literal(true).optional().describe('Teachers do not see this cohort'),
        member_count: z.int(),
        members: z.array(person).optional(),
      }),
    ),
    next_cursor: z.string().optional(),
    note: z.string().optional(),
  }),
  requires: [
    'core_cohort_search_cohorts',
    'core_cohort_get_cohort_members',
    'core_user_get_users_by_field',
  ],
  uses: [CATEGORIES],
  async run({ query, category_id, include_members, cursor }, ctx) {
    const offset = readCursor(cursor);
    if (category_id !== undefined && ctx.availability(CATEGORIES).available) {
      await nameCategory(ctx, category_id);
    }
    const { cohorts, hasMore } = await searchCohorts(ctx, query, category_id, offset);
    if (cohorts.length === 0) {
      const filtered = query !== '' || category_id !== undefined;
      return {
        items: [],
        note: filtered
          ? 'No cohort matches. Try without query or category_id.'
          : 'No cohorts here.',
      };
    }
    const members = await readMembers(
      ctx,
      cohorts.map(({ id }) => id),
    );
    const people = include_members ? await nameMembers(ctx, members) : undefined;

    const rows = cohorts.map(({ id, name, description, visible }) => ({
      id,
      name: plainName(name),
      description: toMarkdown(description) || undefined,
      hidden: visible === false || undefined,
      member_count: members.get(id)?.length ?? 0,
      members: people?.get(id),
    }));
    return page(rows, { offset, hasMore }, ctx.maxResultChars);
  },
});

/** `limitfrom` counts pages, not cohorts, although its description says otherwise. */
async function searchCohorts(
  ctx: ToolContext,
  query: string,
  categoryId: number | undefined,
  offset: number,
): Promise<{ cohorts: MoodleCohort[]; hasMore: boolean }> {
  const scope =
    categoryId === undefined
      ? { context: { contextlevel: 'system' }, includes: 'all' }
      : { context: { contextlevel: 'coursecat', instanceid: categoryId }, includes: 'self' };
  const { page: number, skip } = pageAt(offset, PAGE_SIZE);
  const { cohorts } = await ctx.read<{ cohorts: MoodleCohort[] }>('core_cohort_search_cohorts', {
    query,
    ...scope,
    limitfrom: number,
    limitnum: PAGE_SIZE,
  });
  return { cohorts: cohorts.slice(skip), hasMore: cohorts.length === PAGE_SIZE };
}

export const addCohortMembers = writeTool({
  name: 'moodle_add_cohort_members',
  title: 'Add people to a cohort',
  risk: 'write',
  description:
    'Puts one or more people into a cohort. Courses that enrol this cohort automatically then enrol them too. To add someone to a single course, use moodle_enrol_user.',
  input: memberInput,
  output: z.strictObject({
    cohort,
    members: z.array(person).describe('The people named, who are all in the cohort now'),
  }),
  requires: [
    'core_cohort_add_cohort_members',
    'core_cohort_get_cohorts',
    'core_cohort_get_cohort_members',
    'core_user_get_users_by_field',
  ],
  async plan({ cohort_id, user_ids }, ctx) {
    const { name } = await readCohort(ctx, cohort_id);
    const people = await findPeople(ctx, user_ids);
    const present = await readCohortMembers(ctx, cohort_id);
    const joining = people.filter(({ id }) => !present.has(id));
    const staying = people.filter(({ id }) => present.has(id));
    return {
      summary: [
        joining.length > 0
          ? `Add to the cohort "${name}": ${listPeople(joining)}. Courses that enrol this cohort automatically will enrol them too.`
          : `Nothing to change in the cohort "${name}".`,
        ...(staying.length > 0 ? [`Already members: ${listPeople(staying)}.`] : []),
      ].join(' '),
      calls:
        joining.length > 0
          ? [
              {
                fn: 'core_cohort_add_cohort_members',
                args: {
                  members: joining.map(({ id }) => ({
                    cohorttype: { type: 'id', value: String(cohort_id) },
                    usertype: { type: 'id', value: String(id) },
                  })),
                },
              },
            ]
          : [],
    };
  },
  async report(_results, { cohort_id, user_ids }, ctx) {
    return {
      cohort: await readCohort(ctx, cohort_id),
      members: await findPeople(ctx, user_ids),
    };
  },
});

export const removeCohortMembers = writeTool({
  name: 'moodle_remove_cohort_members',
  title: 'Remove people from a cohort',
  risk: 'destructive',
  description:
    'Takes one or more people out of a cohort. Courses that enrol this cohort automatically then unenrol or suspend them, which can remove their grades there. To end access to a single course, use moodle_unenrol_user.',
  input: memberInput,
  output: z.strictObject({ cohort, removed: z.array(person) }),
  requires: [
    'core_cohort_delete_cohort_members',
    'core_cohort_get_cohorts',
    'core_cohort_get_cohort_members',
    'core_user_get_users_by_field',
  ],
  async plan({ cohort_id, user_ids }, ctx) {
    const { name } = await readCohort(ctx, cohort_id);
    const people = await findPeople(ctx, user_ids);
    requireAll(
      people,
      await readCohortMembers(ctx, cohort_id),
      `Not in the cohort "${name}"`,
      'See the members with moodle_list_cohorts and include_members.',
    );
    return {
      summary: `Remove from the cohort "${name}": ${listPeople(people)}. Courses that enrol this cohort automatically will unenrol or suspend them, and their grades there can be lost.`,
      calls: [
        {
          fn: 'core_cohort_delete_cohort_members',
          args: { members: people.map(({ id }) => ({ cohortid: cohort_id, userid: id })) },
        },
      ],
    };
  },
  async report(_results, { cohort_id, user_ids }, ctx) {
    return {
      cohort: await readCohort(ctx, cohort_id),
      removed: await findPeople(ctx, user_ids),
    };
  },
});

async function readCohort(ctx: ToolContext, cohortId: number): Promise<z.output<typeof cohort>> {
  const [found] = await ctx.read<MoodleCohort[]>('core_cohort_get_cohorts', {
    cohortids: [cohortId],
  });
  if (found) return { id: found.id, name: plainName(found.name) };
  throw new MoodleError('not_found', `There is no cohort ${cohortId}.`, {
    hint: 'Find the id with moodle_list_cohorts.',
  });
}

async function readCohortMembers(ctx: ToolContext, cohortId: number): Promise<Set<number>> {
  return new Set((await readMembers(ctx, [cohortId])).get(cohortId));
}

/** User ids by cohort id. */
async function readMembers(ctx: ToolContext, cohortIds: number[]): Promise<Map<number, number[]>> {
  const lists = await ctx.read<{ cohortid: number; userids: number[] }[]>(
    'core_cohort_get_cohort_members',
    { cohortids: cohortIds },
  );
  return new Map(lists.map(({ cohortid, userids }) => [cohortid, userids]));
}
