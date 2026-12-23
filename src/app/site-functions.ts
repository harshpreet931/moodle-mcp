import { readFile } from 'node:fs/promises';
import type { Classification, MoodleFunctionDump } from '../catalog/from-moodle.ts';
import { mergeDump } from '../catalog/load.ts';
import type { Catalog } from '../catalog/types.ts';
import type { MoodleTransport, SiteInfo } from '../moodle/types.ts';

const DESCRIBE = 'local_mcpbridge_describe_functions';
const CLASSIFICATION = new URL('../../catalog/classification.json', import.meta.url);

/** With the companion plugin, a site can describe functions of its other plugins. */
export async function addSiteFunctions(
  catalog: Catalog,
  site: SiteInfo,
  transport: MoodleTransport,
): Promise<Catalog> {
  const missing = new Set([...site.functions].filter((name) => !catalog.get(name)));
  if (missing.size === 0 || !site.functions.has(DESCRIBE)) return catalog;
  try {
    const answer = await transport.call(DESCRIBE, { names: [...missing] }, { readOnly: true });
    const described = JSON.parse((answer as { json: string }).json) as MoodleFunctionDump[];
    const classification = JSON.parse(await readFile(CLASSIFICATION, 'utf8')) as Record<
      string,
      Classification
    >;
    // Only what was asked for: a site must not replace a reviewed description.
    const functions = described.filter((fn) => missing.has(fn.name));
    return mergeDump(catalog, { release: catalog.release, functions }, classification);
  } catch {
    // The rest of the server works without them, and they stay listed as undescribed.
    console.error(`${DESCRIBE} failed; plugin functions of this site cannot be called.`);
    return catalog;
  }
}
