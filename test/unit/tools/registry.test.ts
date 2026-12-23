import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as z from 'zod/v4';
import type { SurfaceConfig } from '../../../src/config/types.ts';
import { gateway } from '../../../src/tools/gateway.ts';
import { buildRegistry } from '../../../src/tools/registry.ts';
import type { RegistryOptions } from '../../../src/tools/registry.ts';
import { toolsets as shipped } from '../../../src/tools/toolsets/index.ts';
import type { CuratedTool, Toolset } from '../../../src/tools/types.ts';
import { fakeCatalog, fakeSpec } from '../../support/fakes.ts';

function tool(name: string, overrides: Partial<CuratedTool> = {}): CuratedTool {
  return {
    name,
    title: name,
    description: name,
    risk: 'read',
    input: z.strictObject({}),
    output: z.strictObject({}),
    requires: [],
    run: async () => ({}),
    ...overrides,
  } as CuratedTool;
}

const toolsets: Toolset[] = [
  {
    name: 'courses',
    description: '',
    default: true,
    tools: [
      tool('moodle_list_courses', { requires: ['core_list'] }),
      tool('moodle_absent', { requires: ['core_list', 'core_absent'] }),
      tool('moodle_forbidden', { requires: ['core_forbidden'] }),
      tool('moodle_upload_file', { needsFilesRoot: true }),
      tool('moodle_rename', { risk: 'write' }),
    ],
  },
  { name: 'admin', description: '', default: false, tools: [tool('moodle_list_cohorts')] },
];

function build(surface: Partial<SurfaceConfig> = {}, options: Partial<RegistryOptions> = {}) {
  return buildRegistry({
    toolsets,
    surface: {
      surface: 'curated',
      toolsets: ['default'],
      tools: [],
      excludeTools: [],
      maxResultChars: 24_000,
      ...surface,
    },
    access: 'read',
    hasFilesRoot: false,
    catalog: fakeCatalog([fakeSpec({ name: 'core_list', risk: 'read' })]),
    availability: (fn) => {
      if (fn === 'core_list') return { available: true, risk: 'read' };
      const why = fn === 'core_forbidden' ? 'policy' : 'not_in_service';
      return { available: false, why, reason: '' };
    },
    ...options,
  });
}

const names = (registry: { tools: { name: string }[] }) => registry.tools.map(({ name }) => name);

test('hides what cannot work and records why', () => {
  const registry = build();
  assert.deepEqual(names(registry), ['moodle_list_courses']);
  const reasons = Object.fromEntries(registry.hidden.map(({ tool, reason }) => [tool, reason]));
  assert.deepEqual(reasons, {
    moodle_absent: 'not_in_service',
    moodle_forbidden: 'policy',
    moodle_upload_file: 'files',
    moodle_rename: 'access',
    moodle_list_cohorts: 'toolset',
    ...Object.fromEntries(gateway.tools.map((entry) => [entry.name, 'surface'])),
  });
});

test('names the functions the token lacks, for listed tools and those below the access level', () => {
  const { missingFunctions } = build(
    {},
    {
      toolsets: [
        {
          name: 'courses',
          description: '',
          default: true,
          tools: [
            tool('moodle_listed', { requires: ['core_list'], uses: ['core_extra'] }),
            tool('moodle_absent', { requires: ['core_list', 'core_absent'] }),
            tool('moodle_rename', { risk: 'write', requires: ['core_rename'] }),
            tool('moodle_forbidden', { requires: ['core_forbidden', 'core_absent'] }),
          ],
        },
        { ...toolsets[1]!, tools: [tool('moodle_other', { requires: ['core_other'] })] },
      ],
    },
  );
  assert.deepEqual(missingFunctions, {
    moodle_listed: ['core_extra'],
    moodle_absent: ['core_absent'],
    moodle_rename: ['core_rename'],
  });
});

test('single tools can be added and removed; removal wins', () => {
  const added = build({ tools: ['moodle_list_cohorts'] });
  assert.deepEqual(names(added), ['moodle_list_courses', 'moodle_list_cohorts']);
  const removed = build({
    toolsets: ['all'],
    tools: ['moodle_list_cohorts'],
    excludeTools: ['moodle_list_cohorts'],
  });
  assert.deepEqual(names(removed), ['moodle_list_courses']);
});

test('naming a tool does not lift the access ceiling', () => {
  assert.ok(!names(build({ tools: ['moodle_rename'] })).includes('moodle_rename'));
});

test('unknown names stop the start with a suggestion', () => {
  assert.throws(
    () => build({ toolsets: ['course'] }),
    /Unknown toolset "course".*"courses".*The toolsets are: default, all, /,
  );
  assert.throws(() => build({ tools: ['moodle_list_cohort'] }), /"moodle_list_cohorts"/);
  assert.throws(() => build({ excludeTools: ['moodle_renam'] }), /"moodle_rename"/);
});

test('the gateway follows the surface and the access level', () => {
  const gatewayTools = (options: Partial<RegistryOptions> = {}) =>
    names(build({ surface: 'hybrid' }, options)).filter((name) => /function/.test(name));
  assert.deepEqual(gatewayTools(), ['moodle_find_functions', 'moodle_call_read_function']);
  assert.equal(gatewayTools({ access: 'destructive' }).length, 4);
});

test('full adds one tool per callable function', () => {
  assert.ok(names(build({ surface: 'full' })).includes('moodle_fn_core_list'));
  assert.ok(
    !names(build({ surface: 'full', excludeTools: ['moodle_fn_core_list'] })).includes(
      'moodle_fn_core_list',
    ),
  );
});

test('shipped tools have unique, conventional names', () => {
  const all = [...shipped, gateway].flatMap((set) => set.tools.map(({ name }) => name));
  assert.equal(new Set(all).size, all.length);
  for (const name of all) assert.match(name, /^moodle_[a-z_]{1,33}$/);
});
