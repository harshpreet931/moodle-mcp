import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import * as z from 'zod/v4';
import { loadCatalog } from '../../../src/catalog/load.ts';
import type { FunctionSpec, Risk } from '../../../src/catalog/types.ts';
import { gateway } from '../../../src/tools/gateway.ts';
import { buildRegistry } from '../../../src/tools/registry.ts';
import { toolsets } from '../../../src/tools/toolsets/index.ts';
import { connectOverHttp } from '../../protocol/clients.ts';
import { fakeApplication } from '../../protocol/fake-application.ts';

/** Only Moodle or the catalogue knows which keys belong here, and both refuse an unknown one. */
const KEYS_CHECKED_LATER = [
  'moodle_create_activity.properties.options',
  'moodle_update_activity.properties.options',
  'moodle_call_read_function.properties.arguments',
  'moodle_call_write_function.properties.arguments',
  'moodle_call_destructive_function.properties.arguments',
];

/** Characters of JSON in the default list. Every conversation pays for them, so growth is a choice. */
const BUDGETS: [Risk, number][] = [
  ['read', 51_000],
  ['write', 66_500],
];

/** Reading tools that leave a trace after all. Their descriptions say so. */
const RECORDS_VIEW: Record<string, string> = {
  moodle_read_discussion: 'mod_forum_get_discussion_posts',
};

const catalog = await loadCatalog();
const everyToolset = [...toolsets, gateway];
const everyTool = everyToolset.flatMap((set) =>
  set.tools.map((tool) => ({ tool, toolset: set.name })),
);
const tools = everyTool.map(({ tool }) => tool);

/** Names of the tools for which `isWrong` holds. */
const offenders = (isWrong: (tool: (typeof tools)[number]) => boolean): string[] =>
  tools.filter(isWrong).map(({ name }) => name);

function specOf(name: string): FunctionSpec {
  const spec = catalog.get(name);
  assert.ok(spec, `${name} is not in the catalogue`);
  return spec;
}

test('names are unique, begin with moodle_ and fit every client', () => {
  assert.deepEqual(
    offenders(({ name }) => !/^moodle_[a-z]+(_[a-z]+)*$/.test(name) || name.length > 40),
    [],
  );
  assert.equal(new Set(tools.map(({ name }) => name)).size, tools.length);
});

test('reading tools only read, and all others say beforehand what they will do', () => {
  assert.deepEqual(
    offenders((tool) => (tool.risk === 'read') !== 'run' in tool),
    [],
  );
  assert.deepEqual(
    offenders((tool) => (tool.risk === 'read') === ('plan' in tool && 'report' in tool)),
    [],
  );
});

test('every function a tool names exists, and reading tools name only harmless ones', () => {
  for (const tool of tools) {
    for (const name of [...tool.requires, ...(tool.uses ?? [])]) {
      const spec = specOf(name);
      if (tool.risk !== 'read') continue;
      assert.equal(spec.risk, 'read', `${tool.name} names ${name}`);
      const isTraced = spec.flags.includes('records_view');
      assert.equal(isTraced, RECORDS_VIEW[tool.name] === name, `${tool.name} names ${name}`);
    }
  }
});

test('no input accepts a field it does not know', () => {
  const tolerant = tools.flatMap(({ name, input }) =>
    looseObjects(z.toJSONSchema(input, { io: 'input' })).map((path) => `${name}${path}`),
  );
  assert.deepEqual(tolerant, KEYS_CHECKED_LATER);
});

/** Paths of the objects that take any key. */
function looseObjects(schema: unknown, path = ''): string[] {
  if (typeof schema !== 'object' || schema === null) return [];
  const isLoose =
    'type' in schema &&
    schema.type === 'object' &&
    (!('additionalProperties' in schema) || schema.additionalProperties !== false);
  const inside = Object.entries(schema).flatMap(([key, value]) =>
    looseObjects(value, `${path}.${key}`),
  );
  return isLoose ? [path, ...inside] : inside;
}

test('the list of tools changes only on purpose', async () => {
  const url = new URL('surface.json', import.meta.url);
  const expected: unknown = JSON.parse(await readFile(url, 'utf8'));
  const actual = everyTool.map(({ tool: { name, risk }, toolset }) => ({ name, risk, toolset }));
  assert.deepEqual(actual, expected, 'Update test/unit/tools/surface.json if this was intended');
});

for (const [access, budget] of BUDGETS) {
  test(`the default list of tools at ${access} fits its budget`, async (t) => {
    const { tools: listed } = buildRegistry({
      toolsets,
      surface: {
        surface: 'hybrid',
        toolsets: ['default'],
        tools: [],
        excludeTools: [],
        maxResultChars: 24_000,
      },
      access,
      hasFilesRoot: false,
      catalog,
      availability: (name) => ({ available: true, risk: specOf(name).risk }),
    });
    const { client } = await connectOverHttp(t, 'modern', { app: fakeApplication(listed) });
    const published = await client.listTools();
    const size = JSON.stringify(published.tools).length;
    t.diagnostic(`${published.tools.length} tools, ${size} characters`);
    assert.ok(size <= budget, `${size} characters`);
  });
}
