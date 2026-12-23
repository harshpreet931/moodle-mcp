import * as z from 'zod/v4';
import { MoodleError } from '../../moodle/types.ts';
import { cursor } from '../shared/inputs.ts';
import { noCourse, plainName } from '../shared/names.ts';
import { page, pageAt, readCursor } from '../shared/page.ts';
import type { Page } from '../shared/page.ts';
import { roomBeside } from '../shared/text-part.ts';
import { toMarkdown } from '../shared/text.ts';
import { toIso } from '../shared/time.ts';
import type { ToolContext, Toolset } from '../types.ts';
import { readTool } from '../types.ts';
import { readActivity } from './courses-activity.ts';
import {
  access,
  activityState,
  readContents,
  shapeAccess,
  shapeState,
} from './courses-contents.ts';
import type { MoodleModule, MoodleSection } from './courses-contents.ts';
import { readFile, uploadFile } from './courses-files.ts';

const PAGE_SIZE = 50;

const listedCourse = z.strictObject({
  id: z.int(),
  name: z.string(),
  short_name: z.string(),
  category: z.string().optional(),
  hidden: z.literal(true).optional().describe('Hidden from students'),
  starts: z.string().optional(),
  ends: z.string().optional(),
  progress: z.number().optional().describe('Percent of tracked activities you completed'),
  teachers: z.array(z.string()).optional(),
});

type ListedCourse = z.input<typeof listedCourse>;

const listCourses = readTool({
  name: 'moodle_list_courses',
  title: 'List courses',
  description:
    'Lists the courses you are enrolled in, or with scope "all" every course of the site you can see, optionally only those matching some words. Use it to find the course_id other tools need. For the courses of another person, use moodle_list_user_courses.',
  input: z.strictObject({
    scope: z
      .enum(['enrolled', 'all'])
      .default('enrolled')
      .describe('Administrators are often enrolled in nothing and need "all"'),
    query: z.string().trim().min(1).max(200).optional().describe('Words in the name or summary'),
    cursor,
  }),
  output: z.strictObject({
    items: z.array(listedCourse),
    next_cursor: z.string().optional(),
    total: z.int().optional(),
    note: z.string().optional(),
  }),
  requires: [
    'core_course_get_enrolled_courses_by_timeline_classification',
    'core_course_search_courses',
  ],
  async run({ scope, query, cursor }, ctx) {
    const offset = readCursor(cursor);
    const list = scope === 'all' ? searchSite : listEnrolled;
    const found = await list(query, offset, ctx);
    if (found.items.length > 0 || offset > 0) return found;
    const where = scope === 'all' ? 'that you can see' : 'you are enrolled in';
    return {
      ...found,
      note: `No course ${where}${query ? ` matches "${query}"` : ''}.${scope === 'enrolled' ? ' Try scope "all".' : ''}`,
    };
  },
});

interface EnrolledCourse {
  id: number;
  fullname: string;
  shortname: string;
  coursecategory?: string;
  visible: boolean;
  startdate: number;
  enddate: number;
  hasprogress: boolean;
  progress?: number | null;
}

async function listEnrolled(
  query: string | undefined,
  offset: number,
  ctx: ToolContext,
): Promise<Page<ListedCourse>> {
  const { courses } = await ctx.read<{ courses: EnrolledCourse[] }>(
    'core_course_get_enrolled_courses_by_timeline_classification',
    {
      // "all" would leave out courses the user removed from their dashboard.
      ...(query
        ? { classification: 'search', searchvalue: query }
        : { classification: 'allincludinghidden' }),
      sort: 'fullname',
      offset,
      limit: PAGE_SIZE + 1,
    },
  );
  const rows = courses.slice(0, PAGE_SIZE).map((course) => ({
    id: course.id,
    name: plainName(course.fullname),
    short_name: plainName(course.shortname),
    category: course.coursecategory && plainName(course.coursecategory),
    ...(!course.visible && { hidden: true as const }),
    starts: toIso(course.startdate),
    ends: toIso(course.enddate),
    ...(course.hasprogress && { progress: Math.round(course.progress ?? 0) }),
  }));
  return page(rows, { offset, hasMore: courses.length > PAGE_SIZE }, ctx.maxResultChars);
}

interface PublicCourse {
  id: number;
  fullname: string;
  shortname: string;
  categoryname: string;
  summary: string;
  contacts: { fullname: string }[];
}

async function searchSite(
  query: string | undefined,
  offset: number,
  ctx: ToolContext,
): Promise<Page<ListedCourse>> {
  const { page: number, skip } = pageAt(offset, PAGE_SIZE);
  const { total, courses } = await ctx.read<{ total: number; courses: PublicCourse[] }>(
    'core_course_search_courses',
    {
      criterianame: 'search',
      criteriavalue: query ?? '',
      page: number,
      perpage: PAGE_SIZE,
    },
  );
  const rows = courses.slice(skip).map((course) => ({
    id: course.id,
    name: plainName(course.fullname),
    short_name: plainName(course.shortname),
    category: plainName(course.categoryname),
    ...teachersOf(course),
  }));
  const hasMore = offset + rows.length < total && rows.length > 0;
  return page(rows, { offset, hasMore, total }, ctx.maxResultChars);
}

function teachersOf({ contacts }: PublicCourse): { teachers?: string[] } {
  return contacts.length > 0 ? { teachers: contacts.map(({ fullname }) => fullname) } : {};
}

const section = z.strictObject({
  number: z.int(),
  name: z.string(),
  ...access,
  summary: z.string().optional(),
});

const activity = z.strictObject({
  cmid: z.int(),
  name: z.string(),
  type: z.string().describe('Such as assign, quiz, forum, page or resource'),
  section: z.int().describe('Number of the section it is in'),
  contains_section: z.int().optional().describe('For a subsection, the number of its own section'),
  ...activityState,
});

const getCourse = readTool({
  name: 'moodle_get_course',
  title: 'Get the outline of a course',
  description:
    'Shows how a course is built: its sections and, in order, every activity with its cmid, type, dates, visibility, access restrictions and your own completion. Use it to find the cmid that other tools need. Give a section number to see one section with its full introduction. To read what an activity contains, use moodle_read_activity. The dates of assignments leave out the closing date, which moodle_list_assignments gives.',
  input: z.strictObject({
    course_id: z.int().positive(),
    section: z.int().min(0).optional().describe('Only this section; 0 is the general one'),
    cursor,
  }),
  output: z.strictObject({
    course: z.strictObject({
      id: z.int(),
      name: z.string(),
      short_name: z.string(),
      category: z.string().optional(),
      url: z.string(),
      hidden: z.literal(true).optional().describe('Hidden from students'),
      starts: z.string().optional(),
      ends: z.string().optional(),
      teachers: z.array(z.string()).optional(),
      summary: z.string().optional(),
    }),
    sections: z.array(section).optional().describe('Only with the first part of the activities'),
    items: z.array(activity).describe('Activities, in the order of the course page'),
    next_cursor: z.string().optional(),
    total: z.int().optional(),
    note: z.string().optional(),
  }),
  requires: ['core_course_get_courses_by_field', 'core_course_get_contents'],
  async run({ course_id: courseId, section: number, cursor }, ctx) {
    const offset = readCursor(cursor);
    const { courses } = await ctx.read<{ courses: DetailedCourse[] }>(
      'core_course_get_courses_by_field',
      { field: 'id', value: String(courseId) },
    );
    const [found] = courses;
    if (!found) throw noCourse(courseId);
    const course = shapeCourse(found, ctx);
    // Moodle gives this field only to people who can enter the course.
    if (found.visible === undefined) {
      return {
        course,
        items: [],
        note: 'You cannot enter this course, so only its public description is shown. You are probably not enrolled, or your enrolment has not begun or has ended.',
      };
    }

    const sections = await readContents(ctx, courseId, {
      excludecontents: 1,
      ...(number !== undefined && { sectionnumber: number }),
    });
    if (number !== undefined && sections.length === 0) throw noSection(number);

    const activities = shapeActivities(sections);
    const rest = {
      course,
      ...(offset === 0 && {
        sections: sections.map((from) => shapeSection(from, number !== undefined)),
      }),
    };
    const at = { offset, hasMore: false, total: activities.length };
    return {
      ...rest,
      ...page(activities.slice(offset), at, roomBeside(rest, ctx.maxResultChars)),
    };
  },
});

interface DetailedCourse extends PublicCourse {
  visible?: number;
  startdate?: number;
  enddate?: number;
}

function noSection(number: number): MoodleError {
  return new MoodleError('not_found', `This course has no section ${number} that you can see.`, {
    hint: 'Leave out section to list all of them.',
  });
}

function shapeCourse(course: DetailedCourse, { siteUrl }: ToolContext) {
  const summary = toMarkdown(course.summary);
  return {
    id: course.id,
    name: plainName(course.fullname),
    short_name: plainName(course.shortname),
    category: plainName(course.categoryname),
    url: `${siteUrl}/course/view.php?id=${course.id}`,
    ...(course.visible === 0 && { hidden: true as const }),
    starts: toIso(course.startdate),
    ends: toIso(course.enddate),
    ...teachersOf(course),
    ...(summary && { summary }),
  };
}

function shapeSection(from: MoodleSection, withSummary: boolean) {
  const summary = withSummary && toMarkdown(from.summary);
  return {
    number: from.section,
    name: plainName(from.name),
    ...shapeAccess(from),
    ...(summary && { summary }),
  };
}

function shapeActivities(sections: MoodleSection[]): z.input<typeof activity>[] {
  const numbers = new Map(sections.map((from) => [from.id, from.section]));
  return sections.flatMap((from) =>
    from.modules.map((module) => {
      const inner = numbers.get(subsectionId(module));
      return {
        cmid: module.id,
        name: plainName(module.name),
        type: module.modname,
        section: from.section,
        ...(inner !== undefined && { contains_section: inner }),
        ...shapeState(module),
      };
    }),
  );
}

/** Id of the section that a subsection activity stands for; NaN for other activities. */
function subsectionId({ modname, customdata }: MoodleModule): number {
  if (modname !== 'subsection' || !customdata) return Number.NaN;
  return Number((JSON.parse(customdata) as { sectionid?: string | number }).sectionid);
}

export const toolset: Toolset = {
  name: 'courses',
  description: 'Courses, their activities and files',
  default: true,
  tools: [listCourses, getCourse, readActivity, readFile, uploadFile],
};
