/** The part of `mod_assign_get_assignments` that says what an assignment takes and gives back. */
export interface AssignmentPlugins {
  /** 1 when nothing is handed in online. */
  nosubmissions?: number;
  /** Settings of the enabled plugins only. */
  configs: { subtype: string; plugin: string; name: string; value: string }[];
}

export function hasPlugin(
  assignment: AssignmentPlugins,
  subtype: 'assignsubmission' | 'assignfeedback',
  plugin: string,
): boolean {
  return settingOf(assignment, subtype, plugin, 'enabled') === '1';
}

const HAND_IN: Record<string, 'text' | 'files'> = { onlinetext: 'text', file: 'files' };

/** What students hand in online; empty when they hand in nothing here. */
export function handInOf(row: AssignmentPlugins): ('text' | 'files' | 'other')[] {
  const plugins = row.configs
    .filter(({ subtype, name }) => subtype === 'assignsubmission' && name === 'enabled')
    // Comments on a submission are a conversation, not something to hand in.
    .filter(({ plugin }) => plugin !== 'comments')
    .filter(({ plugin }) => hasPlugin(row, 'assignsubmission', plugin));
  return [...new Set(plugins.map(({ plugin }) => HAND_IN[plugin] ?? 'other'))];
}

export function settingOf(
  { configs }: AssignmentPlugins,
  subtype: 'assignsubmission' | 'assignfeedback',
  plugin: string,
  name: string,
): string | undefined {
  return configs.find(
    (config) => config.subtype === subtype && config.plugin === plugin && config.name === name,
  )?.value;
}
