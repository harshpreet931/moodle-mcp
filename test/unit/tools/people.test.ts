import assert from 'node:assert/strict';
import { test } from 'node:test';
import { searchesFor, toolset } from '../../../src/tools/toolsets/people.ts';
import type { ToolContext } from '../../../src/tools/types.ts';
import { fakeContext } from '../../support/fakes.ts';

type Result = Record<string, unknown>;
type Rows = Record<string, unknown>[];

/** What a client receives. */
async function run(name: string, input: Result, ctx: ToolContext): Promise<Result> {
  const tool = toolset.tools.find((each) => each.name === name);
  assert.ok(tool && tool.risk === 'read');
  const output = tool.output.parse(await tool.run(tool.input.parse(input), ctx));
  return JSON.parse(JSON.stringify(output)) as Result;
}

const member = (id: number, role: string): Result => ({
  id,
  fullname: `Person ${id}`,
  email: `p${id}@example.com`,
  roles: [{ roleid: 5, name: '', shortname: role }],
  groups: [{ id: 1, name: 'Group A &amp; B', description: 'long' }],
  lastcourseaccess: 0,
});

const optionsOf = (args: Result | undefined): Result =>
  Object.fromEntries(
    ((args?.options ?? []) as { name: string; value: string }[]).map(({ name, value }) => [
      name,
      value,
    ]),
  );

const ENROLLED = 'core_enrol_get_enrolled_users';

test('list_participants is lean unless asked for more', async () => {
  const ctx = fakeContext({ [ENROLLED]: [member(6, 'student')] });
  const lean = await run('moodle_list_participants', { course_id: 2 }, ctx);
  assert.deepEqual(lean.items, [
    {
      id: 6,
      name: 'Person 6',
      roles: ['student'],
      groups: [{ id: 1, name: 'Group A & B' }],
      last_visit: 'never',
    },
  ]);
  const full = await run('moodle_list_participants', { course_id: 2, detail: 'full' }, ctx);
  assert.equal((full.items as Rows)[0]?.email, 'p6@example.com');
});

test('list_participants lets Moodle do the paging and the filtering it can do', async () => {
  const ctx = fakeContext({
    [ENROLLED]: Array.from({ length: 101 }, (_, index) => member(index + 1, 'student')),
  });
  const input = { course_id: 2, group_id: 4, status: 'active', cursor: '100' };
  const result = await run('moodle_list_participants', input, ctx);
  assert.equal((result.items as Rows).length, 100);
  assert.equal(result.next_cursor, '200');
  const { userfields: _, ...options } = optionsOf(ctx.reads[0]?.args);
  assert.deepEqual(options, {
    sortby: 'siteorder',
    groupid: '4',
    onlyactive: '1',
    limitfrom: '100',
    limitnumber: '101',
  });
});

test('list_participants filters by role over the whole course', async () => {
  const people = Array.from({ length: 150 }, (_, index) =>
    member(index + 1, index % 50 === 49 ? 'teacher' : 'student'),
  );
  const ctx = fakeContext({ [ENROLLED]: people });
  const teachers = await run('moodle_list_participants', { course_id: 2, role: 'teacher' }, ctx);
  assert.deepEqual(
    (teachers.items as Rows).map(({ id }) => id),
    [50, 100, 150],
  );
  assert.equal(teachers.total, 3);
  assert.equal(optionsOf(ctx.reads[0]?.args).limitnumber, undefined);

  const none = await run('moodle_list_participants', { course_id: 2, role: 'manager' }, ctx);
  assert.match(String(none.note), /Roles in use: student, teacher/);
});

test('list_participants explains an empty course', async () => {
  const ctx = fakeContext({ [ENROLLED]: [] });
  const result = await run('moodle_list_participants', { course_id: 2 }, ctx);
  assert.match(String(result.note), /separate groups/);
});

test('a name is searched in every split and order, never by an unknown key', () => {
  assert.deepEqual(searchesFor('Ada Lovelace'), [
    { firstname: '%Ada Lovelace%' },
    { lastname: '%Ada Lovelace%' },
    { firstname: '%Ada%', lastname: '%Lovelace%' },
    { firstname: '%Lovelace%', lastname: '%Ada%' },
  ]);
  assert.equal(searchesFor('Mary Ann van Dyke').length, 8);
});

test('one word may also be a username, an id number, a user id or an email address', () => {
  assert.deepEqual(searchesFor('2024'), [
    { firstname: '%2024%' },
    { lastname: '%2024%' },
    { username: '2024' },
    { idnumber: '2024' },
    { id: '2024' },
  ]);
  assert.deepEqual(searchesFor('Ada@Example.com')[0], { email: '%Ada@Example.com%' });
  // Moodle would strip the accent and look for the username "jos".
  assert.ok(!searchesFor('José').some((criteria) => 'username' in criteria));
});

test('wildcards in a query are plain characters', () => {
  assert.deepEqual(searchesFor('%_')[0], { firstname: String.raw`%\%\_%` });
});

test('find_users merges the searches and hides addresses', async () => {
  const ada = { id: 9, fullname: 'Ada', username: 'ada', email: 'a@example.com', suspended: true };
  const ctx = fakeContext({
    core_user_get_users: { users: [ada, { id: 3, fullname: 'Abel', suspended: false }] },
  });
  const result = await run('moodle_find_users', { query: 'a' }, ctx);
  assert.deepEqual(result, {
    items: [
      { id: 3, name: 'Abel' },
      { id: 9, name: 'Ada', suspended: true, username: 'ada' },
    ],
    total: 2,
  });
});

const ACCOUNTS = 'core_user_get_users_by_field';

test('people in a course are marked when their account is suspended', async () => {
  const accounts = [
    { id: 6, fullname: 'Person 6', username: 'p6', suspended: true },
    { id: 7, fullname: 'Person 7', suspended: false },
  ];
  const people = [member(6, 'student'), member(7, 'student')];
  const ctx = fakeContext({
    [ENROLLED]: people,
    core_enrol_search_users: people,
    [ACCOUNTS]: accounts,
  });
  for (const [tool, more] of [
    ['moodle_list_participants', {}],
    ['moodle_list_participants', { role: 'student' }],
    ['moodle_find_users', { query: 'person' }],
  ] as const) {
    const { items } = await run(tool, { course_id: 2, ...more }, ctx);
    assert.deepEqual(
      (items as Rows).map(({ suspended, username }) => [suspended, username]),
      [
        [true, 'p6'],
        [undefined, undefined],
      ],
    );
  }
});

test('nobody with a suspended enrolment does not mean that no account is suspended', async () => {
  const ctx = fakeContext({ [ENROLLED]: [] });
  const input = { course_id: 2, status: 'suspended' };
  const { note } = await run('moodle_list_participants', input, ctx);
  assert.match(String(note), /An account can be suspended although its enrolment is active/);
});

test('find_users finds a user id in a course, but only of its participants', async () => {
  const search = ({ search }: { search: string }) =>
    search === 'Person 6' ? [member(6, 'student'), member(16, 'student')] : [];
  const ctx = fakeContext({
    core_enrol_search_users: search,
    [ACCOUNTS]: ({ values }: { values: string[] }) =>
      values.map((id) => ({ id: Number(id), fullname: `Person ${id}` })),
  });
  const find = async (query: string) =>
    (await run('moodle_find_users', { query, course_id: 2 }, ctx)).items as Rows;
  assert.deepEqual(
    (await find('6')).map(({ id }) => id),
    [6],
  );
  assert.deepEqual(await find('8'), []);
});

test('find_users mentions accents when nobody matches', async () => {
  const ctx = fakeContext({ core_user_get_users: { users: [] } });
  const { note } = await run('moodle_find_users', { query: 'Muller' }, ctx);
  assert.match(String(note), /Accents can matter/);
});

test('find_users searches one course in a single call', async () => {
  const ctx = fakeContext({ core_enrol_search_users: [] });
  const result = await run('moodle_find_users', { query: 'ada', course_id: 2 }, ctx);
  assert.match(String(result.note), /in this course/);
  assert.deepEqual(ctx.reads, [
    {
      fn: 'core_enrol_search_users',
      args: { courseid: 2, search: 'ada', searchanywhere: true, page: 0, perpage: 100 },
      options: undefined,
    },
  ]);
});
