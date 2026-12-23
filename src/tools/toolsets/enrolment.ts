import * as z from 'zod/v4';
import { MoodleError } from '../../moodle/types.ts';
import { cursor } from '../shared/inputs.ts';
import { courseName, plainName } from '../shared/names.ts';
import { page, readCursor } from '../shared/page.ts';
import {
  findPeople,
  listPeople,
  person,
  readParticipants,
  requireAll,
  userIds,
} from '../shared/people.ts';
import type { Participant } from '../shared/people.ts';
import { isoTime, toIso } from '../shared/time.ts';
import type { Toolset } from '../types.ts';
import { readTool, writeTool } from '../types.ts';
import { LIST_ROLES, resolveRole } from './enrolment-roles.ts';

const course = z.strictObject({ id: z.int(), name: z.string() });

const participant = z.strictObject({
  id: z.int(),
  name: z.string(),
  roles: z.array(z.string()).describe('Short names'),
});

const enrolledCourse = z.strictObject({
  id: z.int(),
  name: z.string(),
  short_name: z.string(),
  hidden: z.literal(true).optional().describe('Hidden from students'),
  starts: z.string().optional(),
  ends: z.string().optional(),
  progress: z.number().optional().describe('Percent of tracked activities completed'),
  completed: z.boolean().optional(),
  last_visit: z.string().optional(),
});

interface MoodleCourse {
  id: number;
  fullname: string;
  shortname: string;
  visible: number;
  startdate?: number | null;
  enddate?: number | null;
  progress?: number | null;
  completed?: boolean | null;
  lastaccess?: number | null;
}

const LEFT_OUT =
  'Moodle leaves out enrolments that are suspended, have ended or not begun, hidden courses the person cannot open, and courses whose participants you may not view.';

const listUserCourses = readTool({
  name: 'moodle_list_user_courses',
  title: "List a person's courses",
  description:
    'Lists the courses a person is enrolled in now, with their progress and last visit. To see who is in one course, use moodle_list_participants; to browse or search all courses, use moodle_list_courses.',
  input: z.strictObject({
    user_id: z.int().positive().optional().describe('Leave out for yourself'),
    cursor,
  }),
  output: z.strictObject({
    user: person,
    items: z.array(enrolledCourse),
    next_cursor: z.string().optional(),
    note: z.string().optional(),
  }),
  requires: ['core_enrol_get_users_courses', 'core_user_get_users_by_field'],
  async run(input, ctx) {
    const userId = input.user_id ?? ctx.site.userId;
    const offset = readCursor(input.cursor);
    const [user] = await findPeople(ctx, [userId]);
    const courses = await ctx.read<MoodleCourse[]>('core_enrol_get_users_courses', {
      userid: userId,
      returnusercount: false,
    });
    if (user?.name === undefined && courses.length === 0) {
      throw new MoodleError('not_found', `There is no user ${userId} that you can see.`, {
        hint: 'Find the right user_id with moodle_find_users.',
      });
    }
    const rows = courses.slice(offset).map(shapeCourse);
    return {
      user: user ?? { id: userId },
      ...page(rows, { offset, hasMore: false }, ctx.maxResultChars),
      note: `${courses.length === 0 ? 'No current enrolment that you can see. ' : ''}${LEFT_OUT}`,
    };
  },
});

function shapeCourse(from: MoodleCourse): z.input<typeof enrolledCourse> {
  return {
    id: from.id,
    name: plainName(from.fullname),
    short_name: plainName(from.shortname),
    ...(from.visible === 0 && { hidden: true as const }),
    starts: toIso(from.startdate),
    ends: toIso(from.enddate),
    progress: typeof from.progress === 'number' ? Math.round(from.progress) : undefined,
    completed: from.completed ?? undefined,
    last_visit: toIso(from.lastaccess),
  };
}

const enrolUser = writeTool({
  name: 'moodle_enrol_user',
  title: 'Enrol people in a course',
  risk: 'write',
  description:
    'Enrols one or more people in a course with a role. Find their ids with moodle_find_users. For someone already enrolled, the role is added to those they have, and the dates of their enrolment are replaced and any suspension is lifted. Moodle may send each person a welcome message.',
  input: z.strictObject({
    course_id: z.int().positive(),
    user_ids: userIds.describe('One or more people, all with the same role and dates'),
    role: z
      .string()
      .min(1)
      .default('student')
      .describe(
        'Short name of the role. On a standard site "editingteacher" is the Teacher who can edit the course and "teacher" is the Non-editing teacher',
      ),
    starts: isoTime.optional().describe('When access begins; left out, at once'),
    ends: isoTime.optional().describe('When access ends; left out, never'),
  }),
  output: z.strictObject({
    course,
    enrolled: z.array(participant).describe('The people named, with all the roles they now have'),
  }),
  requires: [
    'enrol_manual_enrol_users',
    'core_course_get_courses_by_field',
    'core_enrol_get_enrolled_users',
    'core_user_get_users_by_field',
  ],
  uses: [LIST_ROLES],
  async plan(input, ctx) {
    const { course_id, user_ids, starts, ends } = input;
    if (starts !== undefined && ends !== undefined && ends <= starts) {
      throw new MoodleError('invalid_arguments', '"ends" must be later than "starts".');
    }
    const name = await courseName(ctx, course_id);
    const participants = await readParticipants(ctx, course_id);
    const role = await resolveRole(ctx, course_id, input.role, participants.values());
    const people = await findPeople(ctx, user_ids);
    const roleName = role.label ? `${role.label} (${role.shortName})` : `"${role.shortName}"`;

    return {
      summary: [
        `Enrol in the course "${name}" as ${roleName}: ${listPeople(people)}.`,
        `Access starts ${toIso(starts) ?? 'at once'} and ${ends === undefined ? 'has no end' : `ends ${toIso(ends)}`}.`,
        ...describeEnrolled(user_ids, participants),
        'Moodle may send each of them a welcome message.',
      ].join(' '),
      calls: [
        {
          fn: 'enrol_manual_enrol_users',
          args: {
            enrolments: user_ids.map((userid) => ({
              roleid: role.id,
              userid,
              courseid: course_id,
              timestart: starts,
              timeend: ends,
            })),
          },
        },
      ],
    };
  },
  async report(_results, { course_id, user_ids }, ctx) {
    const participants = await readParticipants(ctx, course_id);
    return {
      course: { id: course_id, name: await courseName(ctx, course_id) },
      enrolled: pick(user_ids, participants).map(shapeParticipant),
    };
  },
});

function describeEnrolled(ids: number[], participants: Map<number, Participant>): string[] {
  const already = pick(ids, participants).map(describeParticipant);
  if (already.length === 0) return [];
  return [
    `Already enrolled: ${already.join(', ')}. They keep these roles; the dates of their enrolment are replaced and any suspension is lifted.`,
  ];
}

const unenrolUser = writeTool({
  name: 'moodle_unenrol_user',
  title: 'Unenrol people from a course',
  risk: 'destructive',
  description:
    'Removes one or more people from a course: they lose access, their roles and groups there, and their grades leave the gradebook. Only manual enrolments can be removed this way; whoever is also enrolled through self-enrolment or a cohort stays, and the result says so. To take someone out of a group only, use moodle_remove_group_members.',
  input: z.strictObject({
    course_id: z.int().positive(),
    user_ids: userIds.describe('People to remove from the course'),
  }),
  output: z.strictObject({
    course,
    removed: z.array(person),
    still_enrolled: z.array(participant).optional(),
    note: z.string().optional(),
  }),
  requires: [
    'enrol_manual_unenrol_users',
    'core_course_get_courses_by_field',
    'core_enrol_get_enrolled_users',
    'core_user_get_users_by_field',
  ],
  async plan({ course_id, user_ids }, ctx) {
    const name = await courseName(ctx, course_id);
    const participants = await readParticipants(ctx, course_id);
    const strangers = user_ids.filter((id) => !participants.has(id));
    requireAll(
      await findPeople(ctx, strangers),
      participants,
      `Not enrolled in "${name}"`,
      'See who is enrolled with moodle_list_participants.',
    );
    const people = pick(user_ids, participants).map(describeParticipant);
    return {
      summary: `Unenrol from the course "${name}": ${people.join(', ')}. They lose access, their roles and groups in the course, and their grades leave the gradebook. Enrolling them again may not bring the grades back.`,
      calls: [
        {
          fn: 'enrol_manual_unenrol_users',
          args: { enrolments: user_ids.map((userid) => ({ userid, courseid: course_id })) },
        },
      ],
    };
  },
  /** Moodle says nothing when an enrolment is not a manual one and therefore stays. */
  async report(_results, { course_id, user_ids }, ctx) {
    const participants = await readParticipants(ctx, course_id);
    const remaining = pick(user_ids, participants);
    const removed = user_ids.filter((id) => !participants.has(id));
    return {
      course: { id: course_id, name: await courseName(ctx, course_id) },
      removed: await findPeople(ctx, removed),
      ...(remaining.length > 0 && {
        still_enrolled: remaining.map(shapeParticipant),
        note: 'Those still enrolled have an enrolment that is not manual, such as self-enrolment or a cohort. It can only be ended there or on the participants page of the course.',
      }),
    };
  },
});

function shapeParticipant({ id, fullname, roles = [] }: Participant): z.output<typeof participant> {
  return { id, name: fullname, roles: roles.map((role) => role.shortname) };
}

function describeParticipant(from: Participant): string {
  const { id, name, roles } = shapeParticipant(from);
  return `${name} (id ${id}, ${roles.join(', ') || 'no role'})`;
}

function pick(ids: number[], participants: Map<number, Participant>): Participant[] {
  return ids.flatMap((id) => participants.get(id) ?? []);
}

export const toolset: Toolset = {
  name: 'enrolment',
  description: 'Enrol and unenrol people',
  default: false,
  tools: [listUserCourses, enrolUser, unenrolUser],
};
