import * as z from 'zod/v4';
import { MoodleError } from '../../moodle/types.ts';
import { cursor } from '../shared/inputs.ts';
import { courseName, plainName } from '../shared/names.ts';
import { newName } from '../shared/new-name.ts';
import { page, readCursor } from '../shared/page.ts';
import {
  findPeople,
  listPeople,
  nameMembers,
  person,
  readParticipants,
  requireAll,
  userIds,
} from '../shared/people.ts';
import type { Person } from '../shared/people.ts';
import { FORMAT_HTML, toHtml, toMarkdown } from '../shared/text.ts';
import type { ToolContext, Toolset } from '../types.ts';
import { readTool, writeTool } from '../types.ts';

interface MoodleGroup {
  id: number;
  courseid: number;
  name: string;
  description: string;
}

const group = z.strictObject({ id: z.int(), name: z.string() });

const listedGroup = z.strictObject({
  ...group.shape,
  description: z.string().optional(),
  member_count: z.int(),
  members: z.array(person).optional(),
});

const memberInput = z.strictObject({
  group_id: z.int().positive().describe('From moodle_list_groups'),
  user_ids: userIds.describe('One or more people'),
});

const listGroups = readTool({
  name: 'moodle_list_groups',
  title: 'List course groups',
  description:
    'Lists the groups of a course with the number of members, and their names with include_members. It needs permission to manage groups in the course. For everyone in the course, grouped or not, use moodle_list_participants.',
  input: z.strictObject({
    course_id: z.int().positive(),
    include_members: z.boolean().default(false).describe('Also name the members of each group'),
    cursor,
  }),
  output: z.strictObject({
    items: z.array(listedGroup),
    next_cursor: z.string().optional(),
    total: z.int().optional(),
    note: z.string().optional(),
  }),
  requires: [
    'core_group_get_course_groups',
    'core_group_get_group_members',
    'core_user_get_users_by_field',
  ],
  async run({ course_id, include_members, cursor }, ctx) {
    const offset = readCursor(cursor);
    const all = await readCourseGroups(ctx, course_id);
    if (all.length === 0) {
      return { items: [], note: 'This course has no groups. moodle_create_group makes one.' };
    }
    const groups = all.slice(offset);
    const members = await readMembers(
      ctx,
      groups.map(({ id }) => id),
    );
    const people = include_members ? await nameMembers(ctx, members) : undefined;

    const rows = groups.map(({ id, name, description }) => ({
      id,
      name: plainName(name),
      description: toMarkdown(description) || undefined,
      member_count: members.get(id)?.length ?? 0,
      members: people?.get(id),
    }));
    return page(rows, { offset, hasMore: false, total: all.length }, ctx.maxResultChars);
  },
});

const createGroup = writeTool({
  name: 'moodle_create_group',
  title: 'Create a group',
  risk: 'write',
  description:
    'Creates an empty group in a course, visible to everyone there. Add people afterwards with moodle_add_group_members. Nobody is notified.',
  input: z.strictObject({
    course_id: z.int().positive(),
    name: newName(254).describe('Must differ from the other groups of the course'),
    description: z.string().optional().describe('Plain text'),
  }),
  output: z.strictObject({ group }),
  requires: [
    'core_group_create_groups',
    'core_group_get_course_groups',
    'core_course_get_courses_by_field',
  ],
  async plan({ course_id, name, description = '' }, ctx) {
    const course = await courseName(ctx, course_id);
    // Moodle refuses a second group of the same name without saying why.
    const existing = await readCourseGroups(ctx, course_id);
    const twin = existing.find((each) => plainName(each.name) === name);
    if (twin) {
      throw new MoodleError(
        'invalid_arguments',
        `"${course}" already has a group "${name}" (id ${twin.id}).`,
        { hint: 'Use that group, or choose another name.' },
      );
    }
    return {
      summary: `Create the empty group "${name}" in the course "${course}".`,
      calls: [
        {
          fn: 'core_group_create_groups',
          args: {
            groups: [
              {
                courseid: course_id,
                name,
                description: description && toHtml(description),
                descriptionformat: FORMAT_HTML,
              },
            ],
          },
        },
      ],
    };
  },
  async report([created]) {
    const [{ id, name }] = created as [MoodleGroup];
    return { group: { id, name } };
  },
});

const addGroupMembers = writeTool({
  name: 'moodle_add_group_members',
  title: 'Add people to a group',
  risk: 'write',
  description:
    'Puts one or more people into a course group. They must already be enrolled in the course; use moodle_enrol_user first if they are not. Members of other groups stay in those too, and nobody is notified.',
  input: memberInput,
  output: z.strictObject({
    group,
    members: z.array(person).describe('The people named, who are all in the group now'),
  }),
  requires: [
    'core_group_add_group_members',
    'core_group_get_groups',
    'core_group_get_group_members',
    'core_course_get_courses_by_field',
    'core_enrol_get_enrolled_users',
    'core_user_get_users_by_field',
  ],
  async plan({ group_id, user_ids }, ctx) {
    const { name, courseid } = await readGroup(ctx, group_id);
    const course = await courseName(ctx, courseid);
    const people = await findPeople(ctx, user_ids);
    requireAll(
      people,
      await readParticipants(ctx, courseid),
      `Not enrolled in "${course}"`,
      'Only participants of the course can join its groups. Enrol them with moodle_enrol_user.',
    );
    const present = await readGroupMembers(ctx, group_id);
    const joining = people.filter(({ id }) => !present.has(id));
    const staying = people.filter(({ id }) => present.has(id));
    const where = `the group "${name}" of the course "${course}"`;
    return {
      summary: [
        joining.length > 0
          ? `Add to ${where}: ${listPeople(joining)}.`
          : `Nothing to change in ${where}.`,
        ...(staying.length > 0 ? [`Already members: ${listPeople(staying)}.`] : []),
      ].join(' '),
      calls: membershipCall('core_group_add_group_members', group_id, joining),
    };
  },
  async report(_results, { group_id, user_ids }, ctx) {
    return {
      group: await nameGroup(ctx, group_id),
      members: await findPeople(ctx, user_ids),
    };
  },
});

const removeGroupMembers = writeTool({
  name: 'moodle_remove_group_members',
  title: 'Remove people from a group',
  risk: 'destructive',
  description:
    'Takes one or more people out of a course group. They stay enrolled in the course and keep their work and grades, but lose access to whatever is restricted to the group. To remove someone from the course itself, use moodle_unenrol_user.',
  input: memberInput,
  output: z.strictObject({ group, removed: z.array(person) }),
  requires: [
    'core_group_delete_group_members',
    'core_group_get_groups',
    'core_group_get_group_members',
    'core_course_get_courses_by_field',
    'core_user_get_users_by_field',
  ],
  async plan({ group_id, user_ids }, ctx) {
    const { name, courseid } = await readGroup(ctx, group_id);
    const course = await courseName(ctx, courseid);
    const people = await findPeople(ctx, user_ids);
    requireAll(
      people,
      await readGroupMembers(ctx, group_id),
      `Not in the group "${name}"`,
      'See the members with moodle_list_groups and include_members.',
    );
    return {
      summary: `Remove from the group "${name}" of the course "${course}": ${listPeople(people)}. They stay in the course but lose access to whatever is restricted to this group.`,
      calls: membershipCall('core_group_delete_group_members', group_id, people),
    };
  },
  async report(_results, { group_id, user_ids }, ctx) {
    return {
      group: await nameGroup(ctx, group_id),
      removed: await findPeople(ctx, user_ids),
    };
  },
});

function membershipCall(fn: string, groupId: number, people: Person[]) {
  if (people.length === 0) return [];
  return [{ fn, args: { members: people.map(({ id }) => ({ groupid: groupId, userid: id })) } }];
}

function readCourseGroups(ctx: ToolContext, courseId: number): Promise<MoodleGroup[]> {
  return ctx.read('core_group_get_course_groups', { courseid: courseId });
}

async function readGroup(ctx: ToolContext, id: number): Promise<MoodleGroup> {
  const [found] = await ctx.read<MoodleGroup[]>('core_group_get_groups', { groupids: [id] });
  if (found) return { ...found, name: plainName(found.name) };
  throw new MoodleError('not_found', `There is no group ${id}.`, {
    hint: 'Find the id with moodle_list_groups.',
  });
}

async function nameGroup(ctx: ToolContext, id: number): Promise<z.output<typeof group>> {
  return { id, name: (await readGroup(ctx, id)).name };
}

async function readGroupMembers(ctx: ToolContext, groupId: number): Promise<Set<number>> {
  return new Set((await readMembers(ctx, [groupId])).get(groupId));
}

/** User ids by group id. */
async function readMembers(ctx: ToolContext, groupIds: number[]): Promise<Map<number, number[]>> {
  if (groupIds.length === 0) return new Map();
  const lists = await ctx.read<{ groupid: number; userids: number[] }[]>(
    'core_group_get_group_members',
    { groupids: groupIds },
  );
  return new Map(lists.map(({ groupid, userids }) => [groupid, userids]));
}

export const toolset: Toolset = {
  name: 'groups',
  description: 'Course groups',
  default: false,
  tools: [listGroups, createGroup, addGroupMembers, removeGroupMembers],
};
