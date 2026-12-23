import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toolset } from '../../../src/tools/toolsets/admin.ts';
import type { ToolContext } from '../../../src/tools/types.ts';
import { fakeContext } from '../../support/fakes.ts';

const ann = {
  id: 6,
  username: 'ann',
  firstname: 'Ann',
  lastname: 'Lee',
  fullname: 'Ann Lee',
  email: 'ann@example.com',
  suspended: false,
};
const biology = {
  id: 2,
  fullname: 'Biology',
  shortname: 'BIO',
  categoryid: 1,
  summary: '<p>Old</p>',
  visible: 1,
  startdate: 1_893_456_000,
  enddate: 0,
};
const categories = [
  { id: 1, name: 'Science &amp; art', path: '/1', coursecount: 2 },
  { id: 4, name: 'Physics', path: '/1/4', coursecount: 0, visible: 0 },
];

const moodle = {
  core_user_get_users_by_field: ({
    field,
    values,
  }: {
    field: keyof typeof ann;
    values: string[];
  }) => (values.includes(String(ann[field])) ? [ann] : []),
  core_course_get_courses_by_field: { courses: [biology] },
  core_course_get_categories: ({ criteria }: { criteria?: { value: string }[] }) => {
    const wanted = criteria?.[0]?.value.split(',');
    return categories.filter(({ id }) => !wanted || wanted.includes(String(id)));
  },
};

function find(name: string) {
  const tool = toolset.tools.find((each) => each.name === name);
  assert.ok(tool);
  return tool;
}

function plan(
  name: string,
  input: Record<string, unknown>,
  ctx: ToolContext = fakeContext(moodle),
) {
  const tool = find(name);
  assert.ok(tool.risk !== 'read');
  return tool.plan(tool.input.parse(input), ctx);
}

function run(name: string, input: Record<string, unknown>, ctx: ToolContext) {
  const tool = find(name);
  assert.ok(tool.risk === 'read');
  return tool.run(tool.input.parse(input), ctx);
}

const newUser = { username: 'bob', first_name: 'Bob', last_name: 'Ray', email: 'bob@example.com' };

test('no account tool accepts a password', () => {
  for (const name of ['moodle_create_user', 'moodle_update_user']) {
    const { input } = find(name);
    assert.equal(input.safeParse({ ...newUser, user_id: 6, password: 'x' }).success, false);
  }
});

test('a new account gets a password by email', async () => {
  const { summary, calls } = await plan('moodle_create_user', newUser);
  assert.match(summary, /Bob Ray.*"bob".*sends an email with a new password to bob@example.com/);
  assert.match(JSON.stringify(calls), /"createpassword":true/);
});

test('a username or address in use is refused with its owner', async () => {
  const create = (change: object) => plan('moodle_create_user', { ...newUser, ...change });
  await assert.rejects(create({ username: 'ann' }), /username "ann" belongs to Ann Lee \(id 6\)/);
  await assert.rejects(create({ email: 'ann@example.com' }), /email .* belongs to Ann Lee/);
});

test('an address is taken in any case, and for a change as well', async () => {
  const ctx = fakeContext({
    ...moodle,
    core_user_get_users: ({ criteria }: { criteria: { value: string }[] }) => ({
      users: [ann, { ...ann, id: 7, email: 'a_b@example.com' }].filter(
        ({ email }) => email === criteria[0]?.value.replaceAll('\\', '').toLowerCase(),
      ),
    }),
  });
  const create = plan('moodle_create_user', { ...newUser, email: 'Ann@Example.com' }, ctx);
  await assert.rejects(create, /belongs to Ann Lee \(id 6\)/);
  const update = (email: string) => plan('moodle_update_user', { user_id: 6, email }, ctx);
  await assert.rejects(update('a_b@example.com'), /belongs to Ann Lee \(id 7\)/);
  // "_" alone would match any character.
  assert.deepEqual(ctx.reads.at(-1)?.args.criteria, [
    { key: 'email', value: String.raw`a\_b@example.com` },
  ]);
  await update('ANN@example.com');
  await assert.rejects(
    plan('moodle_update_user', { user_id: 7, username: 'ann' }, twoAccounts()),
    /username "ann" belongs to Ann Lee/,
  );
});

const twoAccounts = () =>
  fakeContext({
    core_user_get_users_by_field: ({ field }: { field: string }) =>
      field === 'id' ? [{ ...ann, id: 7, username: 'bob' }] : [ann],
  });

test('usernames and countries that Moodle would refuse are refused with the reason', () => {
  const check = (change: object) =>
    find('moodle_create_user').input.safeParse({ ...newUser, ...change }).error?.message ?? '';
  assert.match(check({ username: 'bob ray' }), /only the letters a to z, digits and/);
  assert.match(check({ country: 'UK' }), /United Kingdom, GB/);
  assert.equal(check({ username: 'bob.ray_1@x-y', country: 'GB' }), '');
});

test('an account change shows old and new values and sends only what differs', async () => {
  const input = { user_id: 6, first_name: 'Anna', last_name: 'Lee', city: 'Pune', suspended: true };
  const { summary, calls } = await plan('moodle_update_user', input);
  assert.equal(
    summary,
    'Change the account of Ann Lee (ann): suspended from no to yes; first name from "Ann" to "Anna"; city from (not set, or not shown to you) to "Pune". They are logged out at once and cannot log in again.',
  );
  assert.deepEqual(calls, [
    {
      fn: 'core_user_update_users',
      args: { users: [{ id: 6, suspended: true, firstname: 'Anna', city: 'Pune' }] },
    },
  ]);
});

test('a change to nothing is refused, and one that changes nothing makes no call', async () => {
  await assert.rejects(plan('moodle_update_user', { user_id: 6 }), /no new value/);
  const same = await plan('moodle_update_user', { user_id: 6, suspended: false });
  assert.deepEqual(same.calls, []);
});

test('the account of this server cannot be suspended', async () => {
  const ctx = fakeContext(moodle);
  const own = { ...ctx, site: { ...ctx.site, userId: 6 } };
  const input = { user_id: 6, suspended: true };
  await assert.rejects(plan('moodle_update_user', input, own), /account you act as/);
});

test('a course change names categories and dates, and keeps what is left out', async () => {
  const { summary, calls } = await plan('moodle_update_course', {
    course_id: 2,
    category_id: 4,
    summary: 'New',
    starts: '2030-01-02T00:00:00Z',
    ends: null,
  });
  assert.equal(
    summary,
    'Change the course "Biology": category from "Science & art" to "Physics"; summary from "Old" to "New"; start from 2030-01-01T00:00:00.000Z to 2030-01-02T00:00:00.000Z.',
  );
  assert.deepEqual(calls, [
    {
      fn: 'core_course_update_courses',
      args: {
        courses: [
          {
            id: 2,
            categoryid: 4,
            summary: '<p>New</p>',
            startdate: 1_893_542_400,
            summaryformat: 1,
          },
        ],
      },
    },
  ]);
});

test('a formatted course summary is replaced only when that is agreed', async () => {
  const summary = '<h3>Aims</h3><p>Read <b>this</b></p>';
  const ctx = fakeContext({
    ...moodle,
    core_course_get_courses_by_field: { courses: [{ ...biology, summary }] },
  });
  const update = (more: object) => plan('moodle_update_course', { course_id: 2, ...more }, ctx);
  await assert.rejects(update({ summary: 'New' }), /has formatting/);
  await update({ summary: 'New', drop_formatting: true });
  await update({ full_name: 'X' });
});

test('a course must end after it starts, whichever date is changed', async () => {
  const ctx = fakeContext({
    ...moodle,
    core_course_get_courses_by_field: { courses: [{ ...biology, enddate: 1_900_000_000 }] },
  });
  const update = (dates: object) => plan('moodle_update_course', { course_id: 2, ...dates }, ctx);
  await assert.rejects(update({ ends: '2029-01-01T00:00:00Z' }), /not later/);
  await assert.rejects(update({ starts: '2031-01-01T00:00:00Z' }), /not later/);
  await update({ starts: '2031-01-01T00:00:00Z', ends: null });
});

test('a copy always tells Moodle whether to include user data', async () => {
  const copy = (more: object) =>
    plan('moodle_duplicate_course', {
      course_id: 2,
      full_name: 'Biology 2',
      short_name: 'BIO2',
      ...more,
    });
  const without = await copy({});
  assert.match(without.summary, /in the category "Science & art".*No user data is included/);
  assert.match(JSON.stringify(without.calls), /\{"name":"users","value":"0"\}/);
  const included = await copy({ include_user_data: true });
  assert.match(included.summary, /User data IS included/);
  assert.match(JSON.stringify(included.calls), /\{"name":"users","value":"1"\}/);
});

test('a category that does not exist is refused before anything is asked', async () => {
  const input = { full_name: 'X', short_name: 'X', category_id: 9 };
  await assert.rejects(plan('moodle_create_course', input), { kind: 'not_found' });
});

test('names with "<" are refused with the reason', () => {
  const { error } = find('moodle_create_course').input.safeParse({
    full_name: 'a <b> c',
    short_name: 'X',
    category_id: 1,
  });
  assert.match(error?.message ?? '', /cannot contain/);
});

test('categories are listed and searched by their full path', async () => {
  const ctx = fakeContext(moodle);
  assert.deepEqual(await run('moodle_list_categories', { query: 'art / phy' }, ctx), {
    items: [{ id: 4, path: 'Science & art / Physics', course_count: 0, hidden: true }],
    total: 1,
  });
  assert.match(
    String((await run('moodle_list_categories', { query: 'law' }, ctx)).note),
    /contains "law"/,
  );
});

test('hidden cohorts are marked, and a category that does not exist is refused', async () => {
  const cohorts = [true, false].map((visible, id) => ({ id, name: `C${id}`, visible }));
  const ctx = fakeContext({
    ...moodle,
    core_cohort_search_cohorts: { cohorts },
    core_cohort_get_cohort_members: [],
  });
  const { items } = (await run('moodle_list_cohorts', { category_id: 1 }, ctx)) as {
    items: { hidden?: boolean }[];
  };
  assert.deepEqual(
    items.map(({ hidden }) => hidden),
    [undefined, true],
  );
  await assert.rejects(run('moodle_list_cohorts', { category_id: 9 }, ctx), /no category 9/);
});

test('pages of cohorts follow the page number that Moodle expects', async () => {
  const all = Array.from({ length: 60 }, (_, i) => ({ id: i, name: `C${i}`, description: '' }));
  const ctx = fakeContext(
    {
      core_cohort_search_cohorts: ({ limitfrom, limitnum }: Record<string, number>) => ({
        cohorts: all.slice(limitfrom! * limitnum!, (limitfrom! + 1) * limitnum!),
      }),
      core_cohort_get_cohort_members: [],
    },
    { maxResultChars: 1_400 },
  );
  const seen: number[] = [];
  let cursor: string | undefined;
  do {
    const result = (await run('moodle_list_cohorts', { cursor }, ctx)) as {
      items: { id: number }[];
      next_cursor?: string;
    };
    seen.push(...result.items.map(({ id }) => id));
    cursor = result.next_cursor;
  } while (cursor);
  assert.deepEqual(
    seen,
    all.map(({ id }) => id),
  );
});
