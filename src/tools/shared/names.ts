import { MoodleError } from '../../moodle/types.ts';
import type { ToolContext } from '../types.ts';

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

/** Moodle returns names escaped for HTML; written back like that, they would be stored escaped. */
export function plainName(name: string): string {
  return name.replace(/&(?:#(\d{1,6})|([a-z]+));/g, (entity, code?: string, word?: string) =>
    code ? String.fromCodePoint(Number(code)) : ((word && ENTITIES[word]) ?? entity),
  );
}

/** Needs core_course_get_courses_by_field. */
export async function courseName(ctx: ToolContext, courseId: number): Promise<string> {
  const { courses } = await ctx.read<{ courses: { fullname: string }[] }>(
    'core_course_get_courses_by_field',
    { field: 'id', value: String(courseId) },
  );
  const [course] = courses;
  if (course) return plainName(course.fullname);
  throw noCourse(courseId);
}

export function noCourse(courseId: number): MoodleError {
  return new MoodleError('not_found', `There is no course ${courseId} that you can see.`, {
    hint: 'Find the right course_id with moodle_list_courses.',
  });
}
