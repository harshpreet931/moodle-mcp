import * as z from 'zod/v4';
import { MoodleError } from '../../moodle/types.ts';
import { handInOf } from '../shared/assignment-plugins.ts';
import type { AssignmentPlugins } from '../shared/assignment-plugins.ts';
import { cursor } from '../shared/inputs.ts';
import { courseName, plainName } from '../shared/names.ts';
import { page, readCursor } from '../shared/page.ts';
import { isoTime } from '../shared/time.ts';
import type { ToolContext } from '../types.ts';
import { readTool } from '../types.ts';

const MY_GROUPS = 'core_group_get_course_user_groups';
const FIND_ACTIVITY = 'core_course_get_course_module_by_instance';
const ASSIGNMENTS = 'mod_assign_get_assignments';
const STATUS = 'mod_assign_get_submission_status';
const ONE_BY_ONE = [ASSIGNMENTS, STATUS];

const DAY = 86_400;
const DEFAULT_DAYS_AHEAD = 60;
const DEFAULT_DAYS_OVERDUE = 14;
const ROWS_PER_PAGE = 25;
/** The most Moodle allows. */
const TO_DOS_PER_CALL = 50;

/** Something Moodle expects the user to do. `instance` is a cmid here, and only here. */
interface ToDo {
  id: number;
  name: string;
  instance: number | null;
  modulename: string | null;
  timesort: number;
  course?: { id: number; fullname: string };
  action?: { name: string; itemcount: number; actionable: boolean; showitemcount: boolean };
}

interface CalendarEvent {
  id: number;
  name: string;
  courseid: number | null;
  modulename: string | null;
  instance: number | null;
  eventtype: string;
  timestart: number;
}

interface Deadline {
  id: number;
  title: string;
  time: number;
  toDo?: string;
  /** Moodle does not let the user do it at the moment. */
  isClosed?: boolean;
  /** Of a to-do. */
  module?: string;
  /** The date for everybody else, when `time` is the user's own extension. */
  originally?: number;
  cmid?: number;
  courseId?: number;
  /** Known only by module and instance; `locate` finds the cmid and course. */
  activity?: { module: string; instance: number };
}

interface Window {
  from: number;
  /** Earlier than `from` to catch overdue work. */
  toDosFrom: number;
  to: number;
}

export const listDeadlines = readTool({
  name: 'moodle_list_deadlines',
  title: 'List deadlines',
  description:
    'Lists what is due, closes or takes place in your courses, earliest first, for students and teachers alike. "to_do" marks what you still have to do yourself, including work up to 14 days overdue; "not_open" says that it cannot be done now. An extension replaces the date of the assignment. For the dates of every activity in a course, past ones included, use moodle_get_course; for who has not handed in, use moodle_list_submissions.',
  input: z.strictObject({
    course_id: z.int().positive().optional().describe('Leave out for all courses you are in'),
    from: isoTime
      .optional()
      .describe('Start of the period, ISO 8601 with offset. Default: today, plus overdue work'),
    to: isoTime.optional().describe('End of the period. Default: 60 days after the start'),
    cursor,
  }),
  output: z.strictObject({
    from: z.string(),
    to: z.string(),
    items: z.array(
      z.strictObject({
        title: z.string(),
        time: z.string(),
        to_do: z.string().optional().describe('What you still have to do'),
        not_open: z
          .literal(true)
          .optional()
          .describe('The to_do cannot be done now: it opens later or has closed'),
        overdue: z.literal(true).optional(),
        originally: z.string().optional().describe('Date for the others; "time" is your extension'),
        cmid: z.int().optional(),
        course: z.strictObject({ id: z.int(), name: z.string() }).optional(),
      }),
    ),
    next_cursor: z.string().optional(),
    total: z.int().optional(),
    note: z.string().optional(),
  }),
  requires: [
    'core_calendar_get_action_events_by_timesort',
    'core_calendar_get_calendar_events',
    'core_course_get_courses_by_field',
    'core_enrol_get_users_courses',
  ],
  uses: [MY_GROUPS, FIND_ACTIVITY, ...ONE_BY_ONE],
  async run(input, ctx) {
    const now = Math.floor(Date.now() / 1000);
    const window = windowOf(input, now);
    const courses = await coursesInScope(ctx, input.course_id);
    const [toDos, { dates, incomplete }] = await Promise.all([
      readToDos(ctx, window),
      readDates(ctx, window, [...courses.keys()]),
    ]);
    // Moodle adjusts to-dos to the user's own extensions, so they replace the plain dates.
    const general = incomplete ? await withoutToDos(ctx, dates, toDos) : dates;
    const byId = new Map([...general, ...toDos.map(fromToDo)].map((each) => [each.id, each]));
    const extended = await withExtensions(ctx, window, [...byId.values()]);
    const doable = await withoutOffline(ctx, window, extended);
    const deadlines = await inCourse(ctx, doable, input.course_id);
    deadlines.sort((a, b) => a.time - b.time || a.id - b.id);

    const offset = readCursor(input.cursor);
    const chosen = deadlines.slice(offset, offset + ROWS_PER_PAGE);
    const located = await Promise.all(chosen.map((each) => locate(ctx, each)));
    const names = new Map([...toDoCourses(toDos), ...courses]);
    const position = {
      offset,
      hasMore: offset + chosen.length < deadlines.length,
      total: deadlines.length,
    };
    return {
      from: isoOf(window.from),
      to: isoOf(window.to),
      ...page(
        located.map((each) => shape(each, names, now)),
        position,
        ctx.maxResultChars,
      ),
      ...describeGaps(deadlines.length, courses.size, incomplete),
    };
  },
});

function windowOf(input: { from?: number | undefined; to?: number | undefined }, now: number) {
  // The start of the day keeps the list, and so the cursor, the same from one page to the next.
  const from = input.from ?? now - (now % DAY);
  const to = input.to ?? from + DEFAULT_DAYS_AHEAD * DAY;
  if (to <= from) throw new MoodleError('invalid_arguments', '"to" must be later than "from".');
  const toDosFrom = input.from ?? from - DEFAULT_DAYS_OVERDUE * DAY;
  return { from, to, toDosFrom };
}

async function coursesInScope(
  ctx: ToolContext,
  courseId: number | undefined,
): Promise<Map<number, string>> {
  if (courseId !== undefined) {
    return new Map([[courseId, await courseName(ctx, courseId)]]);
  }
  const mine = await ctx.read<{ id: number; fullname: string }[]>('core_enrol_get_users_courses', {
    userid: ctx.site.userId,
    returnusercount: false,
  });
  return new Map(mine.map(({ id, fullname }) => [id, plainName(fullname)]));
}

async function readToDos(ctx: ToolContext, { toDosFrom, to }: Window): Promise<ToDo[]> {
  const toDos: ToDo[] = [];
  for (;;) {
    const last = toDos.at(-1);
    const { events } = await ctx.read<{ events: ToDo[] }>(
      'core_calendar_get_action_events_by_timesort',
      {
        timesortfrom: toDosFrom,
        timesortto: to,
        limitnum: TO_DOS_PER_CALL,
        limittononsuspendedevents: true,
        ...(last && { aftereventid: last.id }),
      },
    );
    toDos.push(...events);
    if (events.length < TO_DOS_PER_CALL) return toDos;
  }
}

async function readDates(
  ctx: ToolContext,
  { from, to }: Window,
  courseIds: number[],
): Promise<{ dates: Deadline[]; incomplete: boolean }> {
  const groupIds = await myGroups(ctx);
  const places = {
    ...(courseIds.length > 0 && { courseids: courseIds }),
    // Without them Moodle gives the general date to a group that has its own.
    ...(groupIds.length > 0 && { groupids: groupIds }),
  };
  const { calendar, incomplete } = await readCalendar(ctx, {
    ...(Object.keys(places).length > 0 && { events: places }),
    options: { timestart: from, timeend: to },
  });
  const { events, warnings } = calendar;
  const refused = warnings?.find(({ item }) => item === 'course');
  if (refused && courseIds.length === 1) {
    throw new MoodleError('permission', `You have no access to course ${refused.itemid}.`);
  }
  const dates = events.filter((event) => !isOpening(event)).map(fromCalendar);
  return { dates, incomplete };
}

interface Calendar {
  events: CalendarEvent[];
  warnings?: { item?: string; itemid?: number }[];
}

/**
 * Deleting a course leaves the extensions of its assignments behind as personal events, and Moodle
 * fails on the first one it meets. Without personal events it can still tell everything else.
 */
async function readCalendar(
  ctx: ToolContext,
  args: { events?: object; options: Record<string, unknown> },
): Promise<{ calendar: Calendar; incomplete: boolean }> {
  const read = (options: object) =>
    ctx.read<Calendar>('core_calendar_get_calendar_events', { ...args, options });
  try {
    return { calendar: await read(args.options), incomplete: false };
  } catch (error) {
    if (!(error instanceof MoodleError) || error.kind !== 'not_found') throw error;
    return { calendar: await read({ ...args.options, userevents: false }), incomplete: true };
  }
}

interface Extension {
  /** Of the event in the calendar. */
  id?: number;
  cmid: number;
  until: number;
}

/** Moodle lists an extension beside the date it replaces, and calls the work overdue by the latter. */
async function withExtensions(
  ctx: ToolContext,
  { toDosFrom }: Window,
  deadlines: Deadline[],
): Promise<Deadline[]> {
  // Without an end: the assignment may be due in the period, and its extension end after it.
  const options = { timestart: toDosFrom, siteevents: false };
  const { calendar, incomplete } = await readCalendar(ctx, { options });
  const events = calendar.events.filter(isExtension);
  if (events.length === 0 && !incomplete) return deadlines;

  const located = await Promise.all(deadlines.map((each) => locateAssignment(ctx, each)));
  const extensions = incomplete
    ? await readExtensionsOneByOne(ctx, located)
    : await Promise.all(
        events.map(async (event) => {
          const { cmid = 0 } = await locate(ctx, fromCalendar(event));
          return { id: event.id, cmid, until: event.timestart };
        }),
      );
  return applyExtensions(located, extensions);
}

/** For users whose calendar Moodle cannot read. */
async function readExtensionsOneByOne(
  ctx: ToolContext,
  deadlines: Deadline[],
): Promise<Extension[]> {
  if (!ONE_BY_ONE.every((fn) => ctx.availability(fn).available)) return [];
  const { courses } = await ctx.read<{ courses: { assignments: Assignment[] }[] }>(ASSIGNMENTS);
  const cmids = new Set(deadlines.map(({ cmid }) => cmid));
  const listed = courses.flatMap(({ assignments }) => assignments).filter((a) => cmids.has(a.cmid));
  const statuses = await Promise.all(
    listed.map(({ id }) =>
      ctx.read<{ lastattempt?: { extensionduedate: number | null } }>(STATUS, { assignid: id }),
    ),
  );
  return listed.flatMap(({ cmid }, i) => {
    const until = statuses[i]?.lastattempt?.extensionduedate;
    return until ? [{ cmid, until }] : [];
  });
}

type Assignment = AssignmentPlugins & { id: number; cmid: number };

/**
 * Moodle calls an assignment to do, and later overdue, even when nothing can be handed in online.
 * Its date stays in the list like that of any event.
 */
async function withoutOffline(
  ctx: ToolContext,
  { from }: Window,
  deadlines: Deadline[],
): Promise<Deadline[]> {
  const suspects = deadlines.filter((each) => each.isClosed && each.module === 'assign');
  if (suspects.length === 0 || !ctx.availability(ASSIGNMENTS).available) return deadlines;
  const courseIds = suspects.flatMap(({ courseId }) => courseId ?? []);
  const { courses } = await ctx.read<{ courses: { assignments: Assignment[] }[] }>(ASSIGNMENTS, {
    courseids: [...new Set(courseIds)],
    includenotenrolledcourses: true,
  });
  const offline = new Set(
    courses
      .flatMap(({ assignments }) => assignments)
      .filter((row) => row.nosubmissions === 1 || handInOf(row).length === 0)
      .map(({ cmid }) => cmid),
  );
  return deadlines.flatMap((each) => {
    if (!each.isClosed || each.cmid === undefined || !offline.has(each.cmid)) return [each];
    const { toDo: _, isClosed: __, ...date } = each;
    return date.time < from ? [] : [date];
  });
}

function isExtension({ modulename, eventtype }: CalendarEvent): boolean {
  return modulename === 'assign' && eventtype === 'extension';
}

function applyExtensions(deadlines: Deadline[], extensions: Extension[]): Deadline[] {
  const byCmid = new Map(extensions.map((each) => [each.cmid, each]));
  const applied = new Set<number | undefined>();
  const changed = deadlines.map((each) => {
    const extension = each.cmid === undefined ? undefined : byCmid.get(each.cmid);
    if (!extension || extension.id === each.id || extension.until === each.time) return each;
    applied.add(extension.id);
    return { ...each, time: extension.until, originally: each.time };
  });
  return changed.filter(({ id }) => !applied.has(id));
}

/** Which dates have a personal one is unknown here, but a to-do always carries the right date. */
async function withoutToDos(
  ctx: ToolContext,
  dates: Deadline[],
  toDos: ToDo[],
): Promise<Deadline[]> {
  const cmids = new Set(toDos.map(({ instance }) => instance));
  const located = await Promise.all(dates.map((each) => locate(ctx, each)));
  return located.filter(({ cmid }) => cmid === undefined || !cmids.has(cmid));
}

async function myGroups(ctx: ToolContext): Promise<number[]> {
  if (!ctx.availability(MY_GROUPS).available) return [];
  const { groups } = await ctx.read<{ groups: { id: number }[] }>(MY_GROUPS);
  return groups.map(({ id }) => id);
}

function isOpening({ modulename, eventtype }: CalendarEvent): boolean {
  return Boolean(modulename) && eventtype.startsWith('open');
}

function fromCalendar(event: CalendarEvent): Deadline {
  const { modulename, instance, courseid } = event;
  return {
    id: event.id,
    title: plainName(event.name),
    time: event.timestart,
    ...(courseid && { courseId: courseid }),
    ...(modulename && instance && { activity: { module: modulename, instance } }),
  };
}

function fromToDo({ id, name, instance, modulename, timesort, course, action }: ToDo): Deadline {
  return {
    id,
    title: plainName(name),
    time: timesort,
    ...(action && {
      toDo: action.showitemcount ? `${action.name} (${action.itemcount})` : action.name,
      isClosed: !action.actionable,
    }),
    ...(instance && { cmid: instance }),
    ...(modulename && { module: modulename }),
    ...(course && { courseId: course.id }),
  };
}

function toDoCourses(toDos: ToDo[]): [number, string][] {
  return toDos.flatMap(({ course }) => (course ? [[course.id, plainName(course.fullname)]] : []));
}

async function inCourse(
  ctx: ToolContext,
  deadlines: Deadline[],
  courseId: number | undefined,
): Promise<Deadline[]> {
  if (courseId === undefined) return deadlines;
  // Moodle does not say to which course a personal extension belongs.
  const known = await Promise.all(
    deadlines.map(async (each) => (each.courseId === undefined ? locate(ctx, each) : each)),
  );
  return known.filter((each) => each.courseId === courseId);
}

function locateAssignment(ctx: ToolContext, deadline: Deadline): Promise<Deadline> {
  const isAssignment = deadline.activity?.module === 'assign';
  return isAssignment ? locate(ctx, deadline) : Promise.resolve(deadline);
}

async function locate(ctx: ToolContext, deadline: Deadline): Promise<Deadline> {
  const { activity, ...rest } = deadline;
  if (!activity || !ctx.availability(FIND_ACTIVITY).available) return rest;
  const { cm } = await ctx.read<{ cm: { id: number; course: number } }>(FIND_ACTIVITY, {
    ...activity,
  });
  return { ...rest, cmid: cm.id, courseId: cm.course };
}

function shape(deadline: Deadline, names: Map<number, string>, now: number) {
  const { title, time, toDo, isClosed, originally, cmid, courseId } = deadline;
  const name = courseId === undefined ? undefined : names.get(courseId);
  return {
    title,
    time: isoOf(time),
    ...(toDo !== undefined && { to_do: toDo }),
    ...(isClosed && { not_open: true as const }),
    ...(toDo !== undefined && time < now && { overdue: true as const }),
    ...(originally !== undefined && { originally: isoOf(originally) }),
    ...(cmid !== undefined && { cmid }),
    ...(courseId !== undefined && name !== undefined && { course: { id: courseId, name } }),
  };
}

function isoOf(seconds: number): string {
  return new Date(seconds * 1000).toISOString();
}

function describeGaps(count: number, courseCount: number, incomplete: boolean): { note?: string } {
  const notes = [
    ...(count === 0 ? [whyEmpty(courseCount)] : []),
    ...(incomplete ? [WITHOUT_PERSONAL_EVENTS] : []),
  ];
  return notes.length > 0 ? { note: notes.join(' ') } : {};
}

const WITHOUT_PERSONAL_EVENTS =
  'Private calendar events are missing here, and an activity without to_do may have another date for you: Moodle cannot read your own events because of a leftover from a deleted course. Only an administrator can remove it, from the database.';

function whyEmpty(courseCount: number): string {
  return courseCount === 0
    ? 'You are not enrolled in any course. Give course_id to see the dates of a course you manage.'
    : 'Nothing is due in this period. Give "from" and "to" to look at another one.';
}
