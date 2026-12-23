import * as z from 'zod/v4';
import { MoodleError } from '../../moodle/types.ts';
import { cursor } from '../shared/inputs.ts';
import { noCourse, plainName } from '../shared/names.ts';
import { newName } from '../shared/new-name.ts';
import { page, readCursor } from '../shared/page.ts';
import {
  dropFormatting,
  FORMAT_HTML,
  requireNoFormatting,
  shorten,
  toHtml,
  toMarkdown,
} from '../shared/text.ts';
import { isoTime, toIso } from '../shared/time.ts';
import type { ToolContext } from '../types.ts';
import { readTool, writeTool } from '../types.ts';
import { argumentsOf, changedSettings, describeChanges } from './admin-changes.ts';

const MAX_SUMMARY_SHOWN = 200;

interface MoodleCategory {
  id: number;
  name: string;
  coursecount: number;
  /** Ids from the top category down to this one, e.g. "/1/4". */
  path: string;
  /** Only for people who manage categories. */
  visible?: number;
}

interface MoodleCourse {
  id: number;
  fullname: string;
  shortname: string;
  categoryid: number;
  summary: string;
  /** Only for people who can enter the course, like the dates. */
  visible?: number;
  startdate?: number;
  enddate?: number;
}

const categoryId = z.int().positive().describe('From moodle_list_categories');
const fullName = newName(1333);
const shortName = newName(255).describe('Unique on the site, e.g. BIO101-2027');

const courseLink = z.strictObject({
  id: z.int(),
  name: z.string(),
  short_name: z.string(),
  url: z.string(),
});

export const listCategories = readTool({
  name: 'moodle_list_categories',
  title: 'List course categories',
  description:
    'Lists the categories that courses are filed under, each with its full path and number of courses. Use it to find the category_id for creating, moving or copying a course. For the courses themselves, use moodle_list_courses.',
  input: z.strictObject({
    query: z.string().min(1).optional().describe('Only paths that contain this text'),
    cursor,
  }),
  output: z.strictObject({
    items: z.array(
      z.strictObject({
        id: z.int(),
        path: z.string().describe('Names from the top category down to this one'),
        course_count: z.int().describe('Courses directly in this category'),
        hidden: z.literal(true).optional().describe('Hidden from students'),
      }),
    ),
    next_cursor: z.string().optional(),
    total: z.int().optional(),
    note: z.string().optional(),
  }),
  requires: ['core_course_get_categories'],
  async run({ query, cursor }, ctx) {
    const offset = readCursor(cursor);
    const categories = await ctx.read<MoodleCategory[]>('core_course_get_categories');
    const names = new Map(categories.map(({ id, name }) => [String(id), plainName(name)]));
    const wanted = query?.toLowerCase() ?? '';
    const rows = categories
      .map(({ id, path, coursecount, visible }) => ({
        id,
        path: nameOfPath(path, names),
        course_count: coursecount,
        ...(visible === 0 && { hidden: true as const }),
      }))
      .filter((row) => row.path.toLowerCase().includes(wanted));
    return {
      ...page(
        rows.slice(offset),
        { offset, hasMore: false, total: rows.length },
        ctx.maxResultChars,
      ),
      ...(rows.length === 0 && {
        note: query ? `No category path contains "${query}".` : 'You can see no categories.',
      }),
    };
  },
});

/** A category can be visible while one above it is not. */
function nameOfPath(path: string, names: Map<string, string>): string {
  const ids = path.split('/').filter(Boolean);
  return ids.map((id) => names.get(id) ?? `(category ${id})`).join(' / ');
}

export const createCourse = writeTool({
  name: 'moodle_create_course',
  title: 'Create a course',
  risk: 'write',
  description:
    'Creates an empty course in a category. Nobody is enrolled in it, not even you; use moodle_enrol_user for the teachers. To start from an existing course, use moodle_duplicate_course.',
  input: z.strictObject({
    full_name: fullName,
    short_name: shortName,
    category_id: categoryId,
    summary: z.string().optional().describe('Plain text shown in course lists'),
    starts: isoTime.optional().describe('Left out, today'),
    ends: isoTime.optional().describe("Left out, by the site's default course length"),
    sections: z.int().min(0).max(52).optional().describe('Number of empty sections'),
    visible: z.boolean().default(true).describe('false hides the course from students'),
  }),
  output: z.strictObject({ course: courseLink }),
  requires: ['core_course_create_courses', 'core_course_get_categories'],
  async plan(input, ctx) {
    const category = await nameCategory(ctx, input.category_id);
    const { starts, ends, summary } = input;
    requireOrder(starts, ends);
    return {
      summary: [
        `Create the course "${input.full_name}" (${input.short_name}) in the category "${category}", ${showVisible(input.visible)}.`,
        `It starts ${toIso(starts) ?? 'today'} and ends ${toIso(ends) ?? "by the site's default"}.`,
        'Nobody is enrolled yet.',
      ].join(' '),
      calls: [
        {
          fn: 'core_course_create_courses',
          args: {
            courses: [
              {
                fullname: input.full_name,
                shortname: input.short_name,
                categoryid: input.category_id,
                summary: summary && toHtml(summary),
                summaryformat: FORMAT_HTML,
                startdate: starts,
                enddate: ends,
                numsections: input.sections,
                visible: Number(input.visible),
              },
            ],
          },
        },
      ],
    };
  },
  async report([created], input, ctx) {
    const [{ id }] = created as [{ id: number }];
    return { course: linkCourse(ctx, id, input.full_name, input.short_name) };
  },
});

export const updateCourse = writeTool({
  name: 'moodle_update_course',
  title: 'Change course settings',
  risk: 'write',
  description:
    'Changes the name, category, dates, summary or visibility of a course. What you leave out stays as it is. To change an activity inside the course, use the activity tools instead. Nobody is notified.',
  input: z.strictObject({
    course_id: z.int().positive(),
    full_name: fullName.optional(),
    short_name: shortName.optional(),
    category_id: categoryId.optional().describe('Moves the course to this category'),
    summary: z.string().optional().describe('Plain text that replaces the whole summary'),
    drop_formatting: dropFormatting,
    starts: isoTime.optional(),
    ends: isoTime.nullable().optional().describe('null removes the end date'),
    visible: z.boolean().optional().describe('false hides the course from students'),
  }),
  output: z.strictObject({ course: courseLink }),
  requires: [
    'core_course_update_courses',
    'core_course_get_courses_by_field',
    'core_course_get_categories',
  ],
  async plan(input, ctx) {
    const { summary, visible } = input;
    const course = await readCourse(ctx, input.course_id);
    requireNoFormatting(summary ? course.summary : undefined, input.drop_formatting);
    const starts = input.starts ?? course.startdate;
    const ends = input.ends === null ? 0 : input.ends;
    if (input.starts !== undefined || ends) requireOrder(starts, ends ?? course.enddate);
    const categories = await nameMove(ctx, course.categoryid, input.category_id);
    const changes = changedSettings([
      { label: 'full name', arg: 'fullname', from: course.fullname, to: input.full_name },
      { label: 'short name', arg: 'shortname', from: course.shortname, to: input.short_name },
      {
        label: 'category',
        arg: 'categoryid',
        from: course.categoryid,
        to: input.category_id,
        show: (id) => `"${categories.get(Number(id))}"`,
      },
      {
        label: 'summary',
        arg: 'summary',
        from: course.summary,
        to: summary && toHtml(summary),
        show: showSummary,
      },
      {
        label: 'start',
        arg: 'startdate',
        from: course.startdate,
        to: input.starts,
        show: showDate,
      },
      {
        label: 'end',
        arg: 'enddate',
        from: course.enddate,
        to: ends,
        show: showDate,
      },
      {
        label: 'visibility',
        arg: 'visible',
        from: course.visible,
        to: visible === undefined ? undefined : Number(visible),
        show: showVisible,
      },
    ]);
    if (changes.length === 0) {
      return { summary: `The course "${course.fullname}" already has these values.`, calls: [] };
    }
    const changed = new Set(changes.map(({ arg }) => arg));
    return {
      summary: `Change the course "${course.fullname}": ${describeChanges(changes)}.`,
      calls: [
        {
          fn: 'core_course_update_courses',
          args: {
            courses: [
              {
                id: course.id,
                ...argumentsOf(changes),
                ...(changed.has('summary') && { summaryformat: FORMAT_HTML }),
                // Moodle refuses an end date that comes without the start date.
                ...(changed.has('enddate') && { startdate: starts }),
              },
            ],
          },
        },
      ],
    };
  },
  async report(_results, { course_id }, ctx) {
    const { id, fullname, shortname } = await readCourse(ctx, course_id);
    return { course: linkCourse(ctx, id, fullname, shortname) };
  },
});

export const duplicateCourse = writeTool({
  name: 'moodle_duplicate_course',
  title: 'Copy a course',
  risk: 'write',
  description:
    'Makes a new course with the sections, activities and settings of an existing one. By default no participants, submissions, grades or posts are copied; include_user_data copies them as well. Large courses take minutes: if the call times out, look for the new short name with moodle_list_courses before trying again.',
  input: z.strictObject({
    course_id: z.int().positive().describe('Course to copy'),
    full_name: fullName,
    short_name: shortName,
    category_id: categoryId.optional().describe('Left out, the category of the original'),
    include_user_data: z
      .boolean()
      .default(false)
      .describe('Also copy the participants and everything they did'),
    visible: z.boolean().default(true).describe('false hides the copy from students'),
  }),
  output: z.strictObject({ course: courseLink }),
  requires: [
    'core_course_duplicate_course',
    'core_course_get_courses_by_field',
    'core_course_get_categories',
  ],
  async plan(input, ctx) {
    const original = await readCourse(ctx, input.course_id);
    const target = input.category_id ?? original.categoryid;
    const category = await nameCategory(ctx, target);
    const people = input.include_user_data
      ? 'User data IS included: participants with their roles, submissions, grades and posts are copied too.'
      : 'No user data is included: participants, submissions, grades and posts are not copied.';
    return {
      summary: `Copy the course "${original.fullname}" to a new course "${input.full_name}" (${input.short_name}) in the category "${category}", ${showVisible(input.visible)}. ${people}`,
      calls: [
        {
          fn: 'core_course_duplicate_course',
          args: {
            courseid: input.course_id,
            fullname: input.full_name,
            shortname: input.short_name,
            categoryid: target,
            visible: Number(input.visible),
            // Always sent: without it Moodle copies the people, contrary to its documentation.
            options: [{ name: 'users', value: input.include_user_data ? '1' : '0' }],
          },
        },
      ],
    };
  },
  async report([created], input, ctx) {
    const { id } = created as { id: number };
    return { course: linkCourse(ctx, id, input.full_name, input.short_name) };
  },
});

/** The stored settings, unfiltered, so that they can be compared with new ones. */
async function readCourse(ctx: ToolContext, courseId: number): Promise<MoodleCourse> {
  const { courses } = await ctx.read<{ courses: MoodleCourse[] }>(
    'core_course_get_courses_by_field',
    { field: 'id', value: String(courseId) },
    { text: 'edit' },
  );
  const [course] = courses;
  if (course) return course;
  throw noCourse(courseId);
}

function requireOrder(starts: number | undefined, ends: number | undefined): void {
  if (!starts || !ends || starts < ends) return;
  throw new MoodleError(
    'invalid_arguments',
    `The course would start ${toIso(starts)} and end ${toIso(ends)}, which is not later.`,
    { hint: 'Give both "starts" and "ends".' },
  );
}

function linkCourse(
  { siteUrl }: ToolContext,
  id: number,
  name: string,
  shortname: string,
): z.output<typeof courseLink> {
  return { id, name, short_name: shortname, url: `${siteUrl}/course/view.php?id=${id}` };
}

export async function nameCategory(ctx: ToolContext, id: number): Promise<string> {
  const name = (await readCategoryNames(ctx, [id])).get(id);
  if (name !== undefined) return name;
  throw new MoodleError('not_found', `There is no category ${id} that you can see.`, {
    hint: 'Find the id with moodle_list_categories.',
  });
}

/** Names of the old and new category, or none when the course stays where it is. */
async function nameMove(
  ctx: ToolContext,
  from: number,
  to: number | undefined,
): Promise<Map<number, string>> {
  if (to === undefined || to === from) return new Map();
  const target = await nameCategory(ctx, to);
  const names = await readCategoryNames(ctx, [from]);
  return new Map([
    [from, names.get(from) ?? `category ${from}`],
    [to, target],
  ]);
}

async function readCategoryNames(ctx: ToolContext, ids: number[]): Promise<Map<number, string>> {
  const categories = await ctx.read<MoodleCategory[]>('core_course_get_categories', {
    criteria: [{ key: 'ids', value: ids.join(',') }],
    addsubcategories: false,
  });
  return new Map(categories.map(({ id, name }) => [id, plainName(name)]));
}

function showVisible(value: unknown): string {
  return value ? 'visible to students' : 'hidden from students';
}

function showDate(value: unknown): string {
  return toIso(Number(value)) ?? 'none';
}

function showSummary(html: unknown): string {
  const text = toMarkdown(String(html));
  if (text === '') return '(empty)';
  return `"${shorten(text, MAX_SUMMARY_SHOWN)}"`;
}
