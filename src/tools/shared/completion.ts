/** Moodle's COMPLETION_* states, by number. */
export const COMPLETION_STATES = ['incomplete', 'complete', 'passed', 'failed'] as const;

export interface CompletionRule {
  rulevalue: { status: number; description: string };
}

/** What the student still has to do, in Moodle's words. */
export function unmetConditions(rules: CompletionRule[]): string[] {
  return rules
    .filter(({ rulevalue }) => rulevalue.status === 0)
    .map(({ rulevalue }) => rulevalue.description);
}
