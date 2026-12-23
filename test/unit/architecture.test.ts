import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SRC = fileURLToPath(new URL('../../src/', import.meta.url));

/** What each part of src/ may import besides itself and the shared schema type. */
const MAY_IMPORT: Record<string, string[]> = {
  'json-schema.ts': [],
  'cli.ts': ['app', 'catalog', 'config', 'mcp', 'moodle', 'policy', 'tools'],
  mcp: ['app', 'catalog', 'config', 'moodle', 'policy', 'tools'],
  app: ['catalog', 'config', 'moodle', 'policy', 'tools'],
  tools: ['catalog', 'config', 'moodle', 'policy'],
  policy: ['catalog', 'config', 'moodle'],
  config: ['catalog', 'moodle'],
  catalog: [],
  moodle: [],
};
const SHARED = 'json-schema.ts';

interface Import {
  file: string;
  specifier: string;
}

const imports = globSync('**/*.ts', { cwd: SRC }).flatMap(importsOf);

function importsOf(file: string): Import[] {
  const source = readFileSync(join(SRC, file), 'utf8');
  const statements = source.matchAll(
    /^(?:import|export)\s[^;]*?\bfrom\s+'([^']+)'|^import\s+'([^']+)'|\bimport\(\s*'([^']+)'/gm,
  );
  return [...statements].map((match) => ({
    file,
    specifier: match[1] ?? match[2] ?? match[3] ?? '',
  }));
}

function partOf(path: string): string {
  return path.split('/')[0] ?? path;
}

test('the scan sees the imports', () => {
  assert.ok(
    imports.some(({ file, specifier }) => file === 'mcp/server.ts' && specifier === './confirm.ts'),
  );
  assert.ok(imports.some(({ specifier }) => specifier === '@modelcontextprotocol/server'));
});

test('dependencies between parts point downwards', () => {
  const violations = imports
    .filter(({ specifier }) => specifier.startsWith('.'))
    .map(({ file, specifier }) => ({
      file,
      target: relative(SRC, join(SRC, dirname(file), specifier)),
    }))
    .filter(({ file, target }) => {
      const [from, to] = [partOf(file), partOf(target)];
      return from !== to && to !== SHARED && !MAY_IMPORT[from]?.includes(to);
    });
  assert.deepEqual(violations, []);
});

test('only mcp/ imports the MCP SDK', () => {
  const violations = imports.filter(
    ({ file, specifier }) =>
      specifier.startsWith('@modelcontextprotocol/') && partOf(file) !== 'mcp',
  );
  assert.deepEqual(violations, []);
});
