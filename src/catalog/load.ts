import { readFile } from 'node:fs/promises';
import {
  buildCatalog,
  type Classification,
  type MoodleDump,
  type MoodleFunctionDump,
} from './from-moodle.ts';
import { createSearch } from './search.ts';
import type { Catalog, CatalogFile } from './types.ts';

// The same relative path from src/catalog and from dist/catalog.
const SHIPPED = new URL('../../catalog/', import.meta.url);

/** The shipped catalogue, plus what this site's own dump adds or replaces. */
export async function loadCatalog(options: { dumpPath?: string } = {}): Promise<Catalog> {
  const shipped = createCatalog((await readJson(new URL('catalog.json', SHIPPED))) as CatalogFile);
  if (options.dumpPath === undefined) return shipped;

  const dump = await readDump(options.dumpPath);
  const classification = await readJson(new URL('classification.json', SHIPPED));
  return mergeDump(shipped, dump, classification as Record<string, Classification>);
}

export function createCatalog(file: CatalogFile): Catalog {
  const byName = new Map(file.functions.map((spec) => [spec.name, spec]));
  const functions = [...byName.values()];
  return {
    release: file.release,
    get: (name) => byName.get(name),
    all: () => functions,
    search: createSearch(functions),
  };
}

/**
 * Entries of `dump` win by name, with the site's own texts: they fit its version, and a schema of one
 * version with our words for another would mislead. Risk comes from `classification`, never the dump.
 */
export function mergeDump(
  catalog: Catalog,
  dump: MoodleDump,
  classification: Record<string, Classification>,
): Catalog {
  const site = buildCatalog(dump, classification);
  return createCatalog({
    release: site.release,
    functions: [...catalog.all(), ...site.functions],
  });
}

async function readDump(path: string): Promise<MoodleDump> {
  let dump: unknown;
  try {
    dump = await readJson(path);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Cannot read the function dump ${path}: ${reason}`, { cause: error });
  }
  if (!isDump(dump)) {
    throw new Error(`${path} is not a function dump. Create it with docker/export-functions.php.`);
  }
  return dump;
}

async function readJson(path: string | URL): Promise<unknown> {
  return JSON.parse(await readFile(path, 'utf8'));
}

function isDump(value: unknown): value is MoodleDump {
  if (typeof value !== 'object' || value === null) return false;
  const { release, functions } = value as Partial<MoodleDump>;
  return typeof release === 'string' && Array.isArray(functions) && functions.every(isFunctionDump);
}

function isFunctionDump(value: unknown): value is MoodleFunctionDump {
  if (typeof value !== 'object' || value === null) return false;
  const { name, component, description, parameters } = value as Partial<MoodleFunctionDump>;
  return (
    typeof name === 'string' &&
    typeof component === 'string' &&
    typeof description === 'string' &&
    parameters?.kind === 'object'
  );
}
