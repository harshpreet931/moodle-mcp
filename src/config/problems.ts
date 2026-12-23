export interface ConfigProblem {
  /** Place of the setting in the config file, or the name as given when it is not a setting. */
  setting: string;
  source: string;
  /** Never quotes the value that was found: it might be a secret in the wrong place. */
  expected: string;
  suggestion?: string;
}

/** Everything wrong with the configuration, safe to print. */
export class ConfigError extends Error {
  readonly problems: ConfigProblem[];

  constructor(problems: ConfigProblem[]) {
    super(['The configuration is not usable:', ...problems.map(describe)].join('\n'));
    this.name = 'ConfigError';
    this.problems = problems;
  }
}

function describe({ setting, source, expected, suggestion }: ConfigProblem): string {
  const hint = suggestion === undefined ? '' : ` Did you mean "${suggestion}"?`;
  return `  ${setting} (${source}): expected ${expected}.${hint}`;
}

export function suggest(suggestion: string | undefined): { suggestion?: string } {
  return suggestion === undefined ? {} : { suggestion };
}
