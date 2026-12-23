/** The subset of JSON Schema 2020-12 that Moodle descriptions can produce. */
export interface JsonSchema {
  type?: string | string[];
  description?: string;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  additionalProperties?: boolean;
  items?: JsonSchema;
  minItems?: number;
  default?: unknown;
  pattern?: string;
  enum?: unknown[];
}
