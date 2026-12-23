// Moodle's descriptions are under the GPL and this server is not, so the catalogue it ships carries
// our own, kept in catalog/descriptions/<domain>.json. The rest of an entry comes from the site dump.
import { readdir, readFile } from 'node:fs/promises';
import { z } from 'zod';
import type { CatalogFile, FunctionSpec } from '../src/catalog/types.ts';
import type { JsonSchema } from '../src/json-schema.ts';

/** Our companion plugin. Its texts are our own already, so they are kept as the dump has them. */
export const PLUGIN = 'local_mcpbridge';

const DIR = new URL('../catalog/descriptions/', import.meta.url);

const text = z.string().regex(/\S/, 'is empty');
/** By domain, then by function. `input` is by argument path, such as `members[].cohorttype.type`. */
const ownTexts = z.record(
  z.string(),
  z.record(
    z.string(),
    z.strictObject({ description: text, input: z.record(z.string(), text).optional() }),
  ),
);
export type OwnTexts = z.output<typeof ownTexts>;

export function parseOwnTexts(value: unknown): OwnTexts {
  const parsed = ownTexts.safeParse(value);
  if (!parsed.success) throw new Error(`catalog/descriptions: ${z.prettifyError(parsed.error)}`);
  return parsed.data;
}

export async function readOwnTexts(): Promise<OwnTexts> {
  const names = (await readdir(DIR)).filter((name) => name.endsWith('.json'));
  const files = names.map(async (name): Promise<[string, unknown]> => [
    name.slice(0, -'.json'.length),
    JSON.parse(await readFile(new URL(name, DIR), 'utf8')),
  ]);
  return parseOwnTexts(Object.fromEntries(await Promise.all(files)));
}

/** Puts our texts in the place of all others. Throws a list of what is missing or matches nothing. */
export function withOwnTexts(catalog: CatalogFile, texts: OwnTexts): CatalogFile {
  const problems: string[] = [];
  const used = new Set<string>();

  const rewrite = (fn: FunctionSpec): FunctionSpec => {
    const output = fn.output && describe(fn.output, {});
    if (fn.component === PLUGIN) return { ...fn, output };

    const own = texts[fn.domain]?.[fn.name];
    used.add(`${fn.domain} ${fn.name}`);
    if (!own) problems.push(`${fn.domain}.json: ${fn.name} has no description`);
    const paths = new Set<string>();
    const input = describe(fn.input, own?.input ?? {}, paths);
    for (const path of Object.keys(own?.input ?? {})) {
      if (!paths.has(path))
        problems.push(`${fn.domain}.json: ${fn.name} has no argument "${path}"`);
    }
    return { ...fn, description: own?.description ?? '', input, output };
  };

  const functions = catalog.functions.map(rewrite);
  for (const [domain, entries] of Object.entries(texts)) {
    for (const name of Object.keys(entries)) {
      if (used.has(`${domain} ${name}`)) continue;
      problems.push(`${domain}.json: ${name} is not a function of this domain`);
    }
  }
  if (problems.length > 0) {
    const list = problems.map((problem) => `  ${problem}`).join('\n');
    throw new Error(`catalog/descriptions does not match the functions of Moodle:\n${list}`);
  }
  return { ...catalog, functions };
}

/** The schema with `texts` as its only descriptions. Adds the path of every argument to `paths`. */
function describe(
  schema: JsonSchema,
  texts: Record<string, string>,
  paths = new Set<string>(),
  path = '',
): JsonSchema {
  const { properties, items, ...rest } = schema;
  delete rest.description;
  if (path) paths.add(path);
  const own = path ? texts[path] : undefined;
  const child = (inner: JsonSchema, at: string) => describe(inner, texts, paths, at);
  return {
    ...rest,
    ...(own && { description: own }),
    ...(properties && {
      properties: Object.fromEntries(
        Object.entries(properties).map(([key, inner]) => [
          key,
          child(inner, path ? `${path}.${key}` : key),
        ]),
      ),
    }),
    ...(items && { items: child(items, `${path}[]`) }),
  };
}
