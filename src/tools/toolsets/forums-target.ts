import { MoodleError } from '../../moodle/types.ts';
import { resolveModule } from '../shared/modules.ts';
import { plainName } from '../shared/names.ts';
import type { ToolContext } from '../types.ts';

export interface Forum {
  cmid: number;
  /** The instance id. Never shown to agents. */
  id: number;
  courseId: number;
  name: string;
  type: string;
  forcesubscribe: number;
}

interface ForumRow {
  id: number;
  cmid: number;
  course: number;
  name: string;
  type: string;
  forcesubscribe: number;
}

/** What `findForum` needs, for `requires`. */
export const FIND_FORUM = ['core_course_get_course_module', 'mod_forum_get_forums_by_courses'];

/** Finds a forum by its cmid, or the announcements forum of a course by the course. */
export async function findForum(
  ctx: ToolContext,
  target: { cmid?: number | undefined; course_id?: number | undefined },
): Promise<Forum> {
  const { cmid, course_id: courseId } = target;
  if ((cmid === undefined) === (courseId === undefined)) {
    throw new MoodleError(
      'invalid_arguments',
      'Give either cmid, for any forum, or course_id, for the announcements of a course.',
    );
  }
  const course = courseId ?? (await resolveModule(ctx, cmid ?? 0, 'forum')).courseId;
  const forums = await ctx.read<ForumRow[]>('mod_forum_get_forums_by_courses', {
    courseids: [course],
  });
  const found = forums.find((forum) =>
    cmid === undefined ? forum.type === 'news' : forum.cmid === cmid,
  );
  if (!found) throw forumNotFound(cmid, course);
  const { id, name, type, forcesubscribe } = found;
  return { cmid: found.cmid, id, courseId: course, name: plainName(name), type, forcesubscribe };
}

function forumNotFound(cmid: number | undefined, courseId: number): MoodleError {
  if (cmid !== undefined) {
    return new MoodleError('permission', `You may not read the discussions of forum ${cmid}.`);
  }
  return new MoodleError(
    'not_found',
    `Course ${courseId} has no announcements forum that you can see.`,
    { hint: 'Find another forum with moodle_get_course and give its cmid.' },
  );
}

const SEPARATE_GROUPS = 1;
/** What `seesOwnGroupsOnly` uses when present. */
export const READ_GROUPS = [
  'core_group_get_activity_groupmode',
  'core_group_get_activity_allowed_groups',
];

/** Whether discussions of other groups are kept from the caller. Moodle leaves them out silently. */
export async function seesOwnGroupsOnly(ctx: ToolContext, forum: Forum): Promise<boolean> {
  if (!READ_GROUPS.every((fn) => ctx.availability(fn).available)) return false;
  const { groupmode } = await readGroupMode(ctx, forum);
  return groupmode === SEPARATE_GROUPS && !(await readAllowed(ctx, forum)).canaccessallgroups;
}

function readGroupMode(ctx: ToolContext, { cmid }: Forum): Promise<{ groupmode: number }> {
  return ctx.read('core_group_get_activity_groupmode', { cmid });
}

function readAllowed(
  ctx: ToolContext,
  { cmid }: Forum,
): Promise<{ groups: Group[]; canaccessallgroups: boolean }> {
  return ctx.read('core_group_get_activity_allowed_groups', { cmid });
}

const ALL_PARTICIPANTS = -1;

export interface Audience {
  /** Undefined when the forum does not use groups. */
  groupId?: number;
  description: string;
}

/**
 * Who a new discussion is for. When left to choose, Moodle files the discussion of somebody who
 * sees all groups under group 0, where participants in separate groups cannot see it.
 */
export async function chooseAudience(
  ctx: ToolContext,
  forum: Forum,
  wanted: number | undefined,
): Promise<Audience> {
  const { groupmode } = await readGroupMode(ctx, forum);
  if (groupmode === 0) {
    if (wanted === undefined) return { description: 'all participants' };
    throw new MoodleError('invalid_arguments', `The forum "${forum.name}" does not use groups.`, {
      hint: 'Leave out group_id: everyone who can read the forum will see the discussion.',
    });
  }

  const { groups, seesAll } = await usableGroups(ctx, forum);
  if (wanted === undefined && seesAll) {
    return { groupId: ALL_PARTICIPANTS, description: 'all participants' };
  }
  const only = groups.length === 1 ? groups[0] : undefined;
  const group = wanted === undefined ? only : groups.find(({ id }) => id === wanted);
  if (group) return { groupId: group.id, description: `the group "${group.name}"` };
  throw noGroup(forum, groups, wanted);
}

interface Group {
  id: number;
  name: string;
}

async function usableGroups(
  ctx: ToolContext,
  forum: Forum,
): Promise<{ groups: Group[]; seesAll: boolean }> {
  const allowed = await readAllowed(ctx, forum);
  const groups = allowed.groups.map(({ id, name }) => ({ id, name: plainName(name) }));
  if (allowed.canaccessallgroups) return { groups, seesAll: true };

  // With visible groups the list has every group, but people may only post in their own.
  const own = await ctx.read<{ groups: Group[] }>('core_group_get_course_user_groups', {
    courseid: forum.courseId,
  });
  const ownIds = new Set(own.groups.map(({ id }) => id));
  return { groups: groups.filter(({ id }) => ownIds.has(id)), seesAll: false };
}

function noGroup(forum: Forum, groups: Group[], wanted: number | undefined): MoodleError {
  if (groups.length === 0) {
    return new MoodleError(
      'permission',
      `The forum "${forum.name}" uses groups, and you are in none that may post there.`,
    );
  }
  const choices = groups.map(({ id, name }) => `${id} "${name}"`).join(', ');
  const problem =
    wanted === undefined
      ? `The forum "${forum.name}" uses groups, so say which group the discussion is for.`
      : `You cannot post for group ${wanted} in the forum "${forum.name}".`;
  return new MoodleError('invalid_arguments', problem, { hint: `Possible group_id: ${choices}.` });
}
