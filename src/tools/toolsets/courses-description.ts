import type { ToolContext } from '../types.ts';
import type { MoodleModule } from './courses-contents.ts';

/** Lists of all activities of one type, by the name Moodle gives the type. */
const LISTS: Record<string, string> = {
  assign: 'mod_assign_get_assignments',
  bigbluebuttonbn: 'mod_bigbluebuttonbn_get_bigbluebuttonbns_by_courses',
  book: 'mod_book_get_books_by_courses',
  choice: 'mod_choice_get_choices_by_courses',
  data: 'mod_data_get_databases_by_courses',
  feedback: 'mod_feedback_get_feedbacks_by_courses',
  folder: 'mod_folder_get_folders_by_courses',
  forum: 'mod_forum_get_forums_by_courses',
  glossary: 'mod_glossary_get_glossaries_by_courses',
  h5pactivity: 'mod_h5pactivity_get_h5pactivities_by_courses',
  imscp: 'mod_imscp_get_imscps_by_courses',
  lesson: 'mod_lesson_get_lessons_by_courses',
  lti: 'mod_lti_get_ltis_by_courses',
  page: 'mod_page_get_pages_by_courses',
  quiz: 'mod_quiz_get_quizzes_by_courses',
  resource: 'mod_resource_get_resources_by_courses',
  scorm: 'mod_scorm_get_scorms_by_courses',
  url: 'mod_url_get_urls_by_courses',
  wiki: 'mod_wiki_get_wikis_by_courses',
  workshop: 'mod_workshop_get_workshops_by_courses',
};

export const descriptionReaders = Object.values(LISTS);

interface Row {
  coursemodule?: number;
  cmid?: number;
  intro?: string;
}

/** For versions of Moodle whose core_course_get_course_module leaves the description out. */
export async function readDescription(
  ctx: ToolContext,
  { course, modname }: { course: number; modname: string },
  { id, description }: MoodleModule,
): Promise<string | undefined> {
  const fn = LISTS[modname];
  if (fn === undefined || !ctx.availability(fn).available) return description;
  const answer = await ctx.read<object>(fn, { courseids: [course] });
  const row = rowsOf(answer).find(({ cmid, coursemodule }) => (coursemodule ?? cmid) === id);
  return row?.intro ?? description;
}

/** Forums come as a bare list, assignments inside their course, others beside the warnings. */
function rowsOf(answer: object): Row[] {
  if (Array.isArray(answer)) return answer;
  if ('courses' in answer) {
    return (answer.courses as { assignments: Row[] }[]).flatMap(({ assignments }) => assignments);
  }
  return Object.values(answer).flat() as Row[];
}
