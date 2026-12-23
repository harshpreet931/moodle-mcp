import { MoodleError } from '../../moodle/types.ts';
import { page } from '../shared/page.ts';
import type { Page } from '../shared/page.ts';
import type { ToolContext } from '../types.ts';

export const GRADE_ITEMS = 'gradereport_user_get_grade_items';
export const GRADABLE_USERS = 'core_grades_get_gradable_users';

/** Moodle reports one student at a time, so a page costs one or more calls for each. */
const STUDENTS_PER_PAGE = 20;

export interface Student {
  id: number;
  name: string;
}

/** Undefined for someone who may not see the others, which is how a student is recognised. */
export async function listStudents(
  ctx: ToolContext,
  courseId: number,
): Promise<Student[] | undefined> {
  if (!ctx.availability(GRADABLE_USERS).available) return undefined;
  try {
    return await readStudents(ctx, courseId);
  } catch (error) {
    if (!(error instanceof MoodleError)) throw error;
    if (error.code === 'nopermissions') return undefined;
    if (error.code !== 'gradesneedregrading') throw error;
    // After a change to the gradebook Moodle lists nobody until someone has opened a grade report.
    await ctx.read(GRADE_ITEMS, { courseid: courseId, userid: ctx.site.userId });
    return readStudents(ctx, courseId);
  }
}

async function readStudents(ctx: ToolContext, courseId: number): Promise<Student[]> {
  const { users } = await ctx.read<{ users: { id: number; fullname: string }[] }>(GRADABLE_USERS, {
    courseid: courseId,
    onlyactive: true,
  });
  return users.map(({ id, fullname }) => ({ id, name: fullname }));
}

/** One page of students, each described by `describe`. */
export async function pageOfStudents<T extends object>(
  ctx: ToolContext,
  students: Student[],
  offset: number,
  describe: (student: Student) => Promise<T>,
): Promise<Page<{ user: Student } & T>> {
  const chosen = students.slice(offset, offset + STUDENTS_PER_PAGE);
  const rows = await Promise.all(chosen.map(async (user) => ({ user, ...(await describe(user)) })));
  const hasMore = offset + chosen.length < students.length;
  return page(rows, { offset, hasMore, total: students.length }, ctx.maxResultChars);
}
