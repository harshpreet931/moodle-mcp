import { MoodleError } from '../../moodle/types.ts';
import type { ToolContext } from '../types.ts';
import { plainName } from './names.ts';

export interface OutlineSection {
  id: number;
  /** Position in the course; 0 is the general section. */
  number: number;
  name: string;
  visible: boolean;
  /** For the inside of a subsection: the instance id of that subsection. */
  subsection?: number;
  activities: { cmid: number; name: string; modname: string }[];
}

interface Section {
  id: number;
  section: number;
  name: string;
  visible: number;
  component: string | null;
  itemid: number | null;
  modules: { id: number; name: string; modname: string }[];
}

/** The sections of a course with the names of their activities. Needs core_course_get_contents. */
export async function readOutline(ctx: ToolContext, courseId: number): Promise<OutlineSection[]> {
  const sections = await ctx.read<Section[]>('core_course_get_contents', {
    courseid: courseId,
    options: [{ name: 'excludecontents', value: '1' }],
  });
  return sections.map(({ id, section, name, visible, component, itemid, modules }) => ({
    id,
    number: section,
    name: plainName(name),
    visible: visible === 1,
    ...(component === 'mod_subsection' && itemid !== null && { subsection: itemid }),
    activities: modules.map((module) => ({
      cmid: module.id,
      name: plainName(module.name),
      modname: module.modname,
    })),
  }));
}

export function findSection(outline: OutlineSection[], number: number): OutlineSection {
  const found = outline.find((section) => section.number === number);
  if (found) return found;
  const known = outline.map((section) => `${section.number} "${section.name}"`).join(', ');
  throw new MoodleError('not_found', `This course has no section number ${number}.`, {
    hint: `Its sections are: ${known}.`,
  });
}
