import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { loadCatalog } from '../../../src/catalog/load.ts';
import type { FunctionSpec } from '../../../src/catalog/types.ts';
import { MoodleError } from '../../../src/moodle/types.ts';
import { gateway } from '../../../src/tools/gateway.ts';
import type { ToolContext } from '../../../src/tools/types.ts';
import { fakeCatalog, fakeContext, fakeSite, fakeSpec, NO_PLAN } from '../../support/fakes.ts';
import type { Responses } from '../../support/fakes.ts';

const catalog = await loadCatalog();

const byId: FunctionSpec['input'] = {
  type: 'object',
  properties: { courseid: { type: 'integer' } },
  required: ['courseid'],
  additionalProperties: false,
};

const specs = [
  fakeSpec({ name: 'core_course_get', risk: 'read', input: byId }),
  fakeSpec({ name: 'core_course_edit', risk: 'write', input: byId }),
  fakeSpec({ name: 'core_course_absent', risk: 'read' }),
  fakeSpec({
    name: 'core_course_act',
    risk: 'write',
    input: {
      type: 'object',
      properties: { action: { type: 'string' } },
      required: ['action'],
      additionalProperties: false,
    },
    riskByArgument: { arguments: ['action'], values: { cm_show: 'write' } },
  }),
];

function context(responses: Responses = {}, overrides: Partial<ToolContext> = {}) {
  const callable = ['core_course_get', 'core_course_edit', 'core_course_act'];
  return fakeContext(responses, {
    catalog: fakeCatalog(specs),
    site: fakeSite({ functions: new Set([...callable, 'local_shop_list_orders']) }),
    availability: (fn) =>
      callable.includes(fn)
        ? { available: true, risk: 'read' }
        : { available: false, why: 'unknown', reason: `${fn} is not described.` },
    surface: { access: 'destructive', toolsets: [], hidden: [], missingFunctions: {} },
    ...overrides,
  });
}

function tool(name: string) {
  const found = gateway.tools.find((entry) => entry.name === name);
  assert.ok(found);
  return found;
}

async function run(name: string, input: Record<string, unknown>, ctx: ToolContext) {
  const entry = tool(name);
  assert.ok(entry.risk === 'read');
  return (await entry.run(entry.input.parse(input), ctx)) as Record<string, unknown>;
}

function plan(name: string, input: Record<string, unknown>, ctx: ToolContext) {
  const entry = tool(name);
  assert.ok(entry.risk !== 'read');
  return entry.plan(entry.input.parse(input), ctx);
}

const callRead = (input: Record<string, unknown>, ctx: ToolContext) =>
  run('moodle_call_read_function', { function: 'core_course_get', ...input }, ctx);

test('a search says what each function needs, which tool calls it and why others cannot be', async () => {
  const { functions } = await run('moodle_find_functions', { query: 'core_course' }, context());
  const hits = functions as Record<string, unknown>[];
  assert.deepEqual(hits[0], {
    name: 'core_course_get',
    description: 'Description of core_course_get',
    domain: 'site',
    risk: 'read',
    required_arguments: ['courseid'],
    available: true,
    call_with: 'moodle_call_read_function',
  });
  const absent = hits.find((hit) => hit.name === 'core_course_absent');
  assert.equal(absent?.available, false);
  assert.equal(absent?.unavailable_reason, 'core_course_absent is not described.');
  assert.equal(absent?.call_with, undefined);
});

test('schemas come only on request', async () => {
  const input = { names: ['core_course_get'], detail: 'schema' };
  const { functions } = await run('moodle_find_functions', input, context());
  assert.deepEqual((functions as Record<string, unknown>[])[0]?.input_schema, byId);
});

test('plugin functions without a description are listed, not hidden', async () => {
  const { functions } = await run('moodle_find_functions', { query: 'shop orders' }, context());
  assert.deepEqual(functions, [
    {
      name: 'local_shop_list_orders',
      available: false,
      unavailable_reason: 'local_shop_list_orders is not described.',
    },
  ]);
});

test('a search that is too large leaves out whole matches and says how many', async () => {
  const ctx = context({}, { maxResultChars: 1_300 });
  const found = await run('moodle_find_functions', { query: 'core_course' }, ctx);
  assert.equal((found.functions as unknown[]).length + (found.omitted as number), 4);
});

test('a caller refuses functions of another risk and names the right one', async () => {
  const input = { function: 'core_course_edit', arguments: { courseid: 2 } };
  await assert.rejects(callRead(input, context()), { hint: /moodle_call_write_function/ });
  await assert.rejects(plan('moodle_call_destructive_function', input, context()), {
    hint: /moodle_call_write_function/,
  });
  const surface = { access: 'read', toolsets: [], hidden: [], missingFunctions: {} } as const;
  await assert.rejects(
    callRead(
      input,
      context({}, { surface: { ...surface, toolsets: [], hidden: [], missingFunctions: {} } }),
    ),
    {
      kind: 'policy_denied',
      hint: /access/,
    },
  );
});

test('arguments that choose a destructive operation move the call to the destructive caller', async () => {
  const input = (action: string) => ({ function: 'core_course_act', arguments: { action } });
  const planned = await plan('moodle_call_write_function', input('cm_show'), context());
  assert.deepEqual(planned.calls, [{ fn: 'core_course_act', args: { action: 'cm_show' } }]);
  await assert.rejects(plan('moodle_call_write_function', input('cm_delete'), context()), {
    message: /cm_show \(write\)/,
    hint: /moodle_call_destructive_function/,
  });
});

test('wrong arguments are explained before the risk is judged', async () => {
  const input = { function: 'core_course_act', arguments: {} };
  await assert.rejects(plan('moodle_call_write_function', input, context()), {
    kind: 'invalid_arguments',
    hint: /action: string/,
  });
});

test('the main list is paged by whole items and nothing is skipped', async () => {
  const courses = Array.from({ length: 40 }, (_, id) => ({ id, name: 'x'.repeat(90) }));
  const ctx = context(
    { core_course_get: { total: 40, courses, warnings: [] } },
    { maxResultChars: 2_000 },
  );
  const seen: number[] = [];
  let offset: number | undefined = 0;
  while (offset !== undefined) {
    const page = await callRead({ arguments: { courseid: 2 }, offset }, ctx);
    assert.ok(JSON.stringify(page).length <= 2_000);
    seen.push(...(page.result as { courses: { id: number }[] }).courses.map(({ id }) => id));
    offset = (page.truncated as { next_offset?: number } | undefined)?.next_offset;
  }
  assert.deepEqual(
    seen,
    courses.map(({ id }) => id),
  );
});

test('fields select properties of the items, or of a result whose items lack them', async () => {
  const site = { sitename: 'S', userid: 4, functions: [{ name: 'f', version: '1' }] };
  const ctx = context({ core_course_get: site });
  const select = async (fields: string[]) =>
    (await callRead({ arguments: { courseid: 2 }, fields }, ctx)).result;
  assert.deepEqual(await select(['name']), { ...site, functions: [{ name: 'f' }] });
  assert.deepEqual(await select(['sitename']), { sitename: 'S' });
  await assert.rejects(select(['nmae']), { hint: /sitename, userid, functions, name, version/ });
});

test('a single value that cannot be cut is an error, not broken data', async () => {
  const ctx = context({ core_course_get: { html: 'x'.repeat(5_000) } }, { maxResultChars: 2_000 });
  await assert.rejects(callRead({ arguments: { courseid: 2 } }, ctx), { kind: 'result_too_large' });
});

test('stored text is read only when asked for', async () => {
  const ctx = context({ core_course_get: {} });
  await callRead({ arguments: { courseid: 2 }, text: 'edit' }, ctx);
  await callRead({ arguments: { courseid: 2 } }, ctx);
  assert.deepEqual(
    ctx.reads.map(({ options }) => options),
    [{ text: 'edit' }, undefined],
  );
});

test('a shortened result of a change does not invite repeating it', async () => {
  const entry = tool('moodle_call_write_function');
  assert.ok(entry.risk !== 'read');
  const ctx = context({}, { maxResultChars: 1_500 });
  const input = entry.input.parse({ function: 'core_course_edit', arguments: { courseid: 2 } });
  const rows = Array.from({ length: 50 }, (_, id) => ({ id, name: 'x'.repeat(50) }));
  const { truncated } = (await entry.report([rows], input, ctx, NO_PLAN)) as {
    truncated: Record<string, unknown>;
  };
  assert.equal(truncated.next_offset, undefined);
  assert.match(String(truncated.reason), /do not repeat/);
});

describe('the question before a raw call', () => {
  const question = async (fn: string, args: Record<string, unknown>, responses: Responses) => {
    const ctx = fakeContext({ [fn]: null, ...responses }, { catalog });
    const { access, ...rest } = ctx.surface;
    assert.equal(access, 'read');
    const level = catalog.get(fn)?.risk;
    const planned = await plan(
      `moodle_call_${level}_function`,
      { function: fn, arguments: args },
      { ...ctx, surface: { access: 'destructive', ...rest } },
    );
    return planned.summary;
  };

  test('names courses and says what is lost', async () => {
    const courses = [{ id: 186, fullname: 'Physics &amp; maths' }];
    const summary = await question(
      'core_course_delete_courses',
      { courseids: [186, 189] },
      { core_course_get_courses_by_field: { courses } },
    );
    assert.match(summary, /"Physics & maths" \(186\)/);
    assert.match(summary, /189 \(name not found\)/);
    assert.match(summary, /submissions and grades/);
  });

  test('names people, cohorts, categories and activities', async () => {
    const people = { core_user_get_users_by_field: [{ id: 39, fullname: 'Ann Lee' }] };
    assert.match(
      await question('core_user_delete_users', { userids: [39] }, people),
      /"Ann Lee" \(39\)/,
    );
    const cohorts = { core_cohort_get_cohorts: [{ id: 41, name: 'Year 1' }] };
    assert.match(
      await question('core_cohort_delete_cohorts', { cohortids: [41] }, cohorts),
      /"Year 1" \(41\)/,
    );
    const categories = { core_course_get_categories: [{ id: 3, name: 'Science' }] };
    assert.match(
      await question(
        'core_course_delete_categories',
        { categories: [{ id: 3, recursive: true }] },
        categories,
      ),
      /"Science" \(3\)/,
    );
    const module = { core_course_get_course_module: { cm: { id: 5, name: 'Essay' } } };
    assert.match(
      await question('core_course_delete_modules', { cmids: [5] }, module),
      /"Essay" \(5\)/,
    );
  });

  test('says which ids nobody looked up, and does not fail without the names', async () => {
    const broken = () => {
      throw new MoodleError('permission', 'No');
    };
    const refused = { core_user_get_users_by_field: broken };
    assert.match(
      await question('core_user_delete_users', { userids: [39] }, refused),
      /Not looked up, so check them: userids 39\./,
    );
    assert.match(
      await question('core_notes_delete_notes', { notes: [4, 5] }, {}),
      /Not looked up, so check them: notes 4, 5\./,
    );
  });
});

test('a domain that does not exist is refused with those that do', async () => {
  const find = gateway.tools.find(({ name }) => name === 'moodle_find_functions');
  assert.ok(find?.risk === 'read');
  await assert.rejects(
    find.run(find.input.parse({ domain: 'gradebook' }), context({}, { catalog })),
    (error: MoodleError) =>
      /no domain "gradebook"/.test(error.message) && /grades, groups/.test(error.hint ?? ''),
  );
  const { functions, note } = await find.run(
    find.input.parse({ query: 'xylophone' }),
    context({}, { catalog }),
  );
  assert.deepEqual(functions, []);
  assert.match(String(note), /English words.*grades, groups/);
});
