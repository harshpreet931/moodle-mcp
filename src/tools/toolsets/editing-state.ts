/** One entry of the JSON text that core_courseformat_update_course returns. Ids may be strings. */
interface StateUpdate {
  name: string;
  action: string;
  fields: { id: string | number };
}

interface ActivityState {
  id: string | number;
  name: string;
  visible: boolean;
  /** Visible, but not listed on the course page. */
  stealth: boolean;
  sectionnumber: number;
  url?: string;
}

interface SectionState {
  id: string | number;
  number: number;
  title: string;
  sectionurl: string;
}

function putsOf<T>(result: unknown, kind: string): T[] {
  const updates = JSON.parse(result as string) as StateUpdate[];
  return updates
    .filter(({ name, action }) => name === kind && action === 'put')
    .map(({ fields }) => fields as T);
}

export function activitiesIn(result: unknown): ActivityState[] {
  return putsOf(result, 'cm');
}

export function sectionsIn(result: unknown): SectionState[] {
  return putsOf(result, 'section');
}
