import type { JsonSchema } from '../json-schema.ts';

/** What a call can do to the site. Ordered: each level includes the ones before it. */
export type Risk = 'read' | 'write' | 'destructive';

/**
 * Extra facts about a function that policy or presentation needs.
 * - `blocked`: never callable unless named in `policy.unblock` (returns credentials, or runs other
 *   functions and so would bypass policy)
 * - `unusable`: cannot succeed with a web service token (needs a browser session key)
 * - `internal`: exists for Moodle's own user interface; hidden from search unless asked for
 * - `sends`: its purpose is to message people
 * - `notifies`: people may be notified as a side effect
 * - `privilege`: changes who can do what, or an account's credentials or status
 * - `records_view`: writes view logs, marks posts as read or may trigger activity completion
 * - `personal_data`: returns identifying data about people
 * - `external`: contacts a system outside Moodle
 */
export type Flag =
  | 'blocked'
  | 'unusable'
  | 'internal'
  | 'sends'
  | 'notifies'
  | 'privilege'
  | 'records_view'
  | 'personal_data'
  | 'external';

/**
 * For functions where arguments choose the operation. `a.b` names an argument inside `a`. The values
 * are joined with `/` and looked up exactly, an absent one as the empty text; anything not listed is
 * `destructive`. Exact matching matters: PHP method names ignore case, so `CM_DELETE` runs `cm_delete`.
 */
export interface RiskByArgument {
  arguments: string[];
  values: Record<string, Risk>;
}

export interface FunctionSpec {
  name: string;
  component: string;
  domain: string;
  description: string;
  /** With `riskByArgument`, the lowest risk of any use. */
  risk: Risk;
  riskByArgument?: RiskByArgument;
  flags: Flag[];
  /** Always an object schema; unknown keys are rejected because Moodle rejects them. */
  input: JsonSchema;
  /**
   * null when the function returns nothing. Descriptive only: never used to reject a response and
   * never published as an MCP output schema, because Moodle returns raw values with their PHP type.
   */
  output: JsonSchema | null;
  deprecated: boolean;
}

export interface CatalogFile {
  release: string;
  functions: FunctionSpec[];
}

export interface FunctionSearch {
  /** With a domain, empty lists the whole domain by name. */
  query: string;
  domain?: string;
  /** With `riskByArgument`, a function matches every risk it can have. */
  risk?: Risk;
  includeInternal?: boolean;
  limit?: number;
}

export interface Catalog {
  release: string;
  get(name: string): FunctionSpec | undefined;
  all(): readonly FunctionSpec[];
  /** Best match first; ties by name. */
  search(query: FunctionSearch): FunctionSpec[];
}
