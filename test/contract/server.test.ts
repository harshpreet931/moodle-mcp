import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { type TestContext, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  type CallToolResult,
  type Client,
  StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { createTransport } from '../../src/moodle/client.ts';
import { Secret } from '../../src/moodle/secret.ts';
import { gateway } from '../../src/tools/gateway.ts';
import { toolsets } from '../../src/tools/toolsets/index.ts';
import { connect, type Era, type Person } from '../protocol/clients.ts';
import { freePort } from '../support/free-port.ts';
import { manifest } from './manifest.ts';

const CLI = fileURLToPath(new URL('../../dist/cli.js', import.meta.url));
const BEARER = 'contract-test-bearer';
const STUDENT = manifest.users.student1;
const EVERY_CHANGE_ASKED = { MOODLE_ACCESS: 'destructive', MOODLE_CONFIRM: 'writes' };

const ON_BY_DEFAULT = [...toolsets.filter((set) => set.default), gateway];
const DEFAULT_READING_TOOLS = ON_BY_DEFAULT.flatMap(({ tools }) => tools)
  .filter(({ risk }) => risk === 'read')
  .map(({ name }) => name);

type Settings = Record<string, string>;
type Connect = (t: TestContext, settings: Settings, person?: Person) => Promise<Client>;

const ways: [string, Connect][] = [
  ['stdio, modern client', (...args) => overStdio('modern', ...args)],
  ['stdio, legacy client', (...args) => overStdio('legacy', ...args)],
  ['HTTP, modern client', overHttp],
];

for (const [name, connectTo] of ways) {
  test(`${name}: finds and reads what the site has`, async (t) => {
    const client = await connectTo(t, {});
    assert.deepEqual(await toolNames(client), DEFAULT_READING_TOOLS);

    const info = dataOf(await call(client, 'moodle_get_site_info'));
    assert.deepEqual(info.user, {
      id: manifest.users.teacher1,
      username: 'teacher1',
      name: 'Teacher Example 1',
      is_site_admin: false,
    });
    assert.equal(info.access, 'read');

    const query = { query: 'list the sections and activities of a course' };
    const found = dataOf(await call(client, 'moodle_find_functions', query));
    const hit = (found.functions as Record<string, unknown>[]).find(
      ({ name }) => name === 'core_course_get_contents',
    );
    assert.equal(hit?.call_with, 'moodle_call_read_function');

    const contents = await call(client, 'moodle_call_read_function', {
      function: 'core_course_get_contents',
      arguments: { courseid: manifest.courseid },
    });
    assert.ok(Array.isArray(dataOf(contents).result));
  });

  test(`${name}: a change happens only when the person accepts it`, async (t) => {
    const text = `contract ${randomUUID()}`;
    t.after(() => deleteNotes(text));
    const questions: string[] = [];
    let action: ReturnType<Person> = 'decline';
    const client = await connectTo(t, EVERY_CHANGE_ASKED, (question) => {
      questions.push(question);
      return action;
    });
    const create = () =>
      call(client, 'moodle_call_write_function', {
        function: 'core_notes_create_notes',
        arguments: {
          notes: [{ userid: STUDENT, courseid: manifest.courseid, publishstate: 'personal', text }],
        },
      });
    const remove = (id: number) =>
      call(client, 'moodle_call_destructive_function', {
        function: 'core_notes_delete_notes',
        arguments: { notes: [id] },
      });

    assert.match(errorOf(await create()), /declined/);
    assert.deepEqual(await findNotes(text), []);

    action = 'accept';
    dataOf(await create());
    const [id, ...others] = await findNotes(text);
    assert.ok(id !== undefined);
    assert.deepEqual(others, []);

    action = 'decline';
    assert.match(errorOf(await remove(id)), /declined/);
    assert.deepEqual(await findNotes(text), [id]);

    action = 'accept';
    dataOf(await remove(id));
    assert.deepEqual(await findNotes(text), []);

    assert.equal(questions.length, 4);
    assert.ok(questions[0]?.includes(text), 'the person sees what will be written');
    assert.ok(questions[2]?.includes(`"notes":[${id}]`), 'the person sees what will be deleted');
  });
}

test('read access refuses a change, whichever tool is asked', async (t) => {
  const client = await overStdio('modern', t, { MOODLE_ACCESS: 'read' }, () => 'accept');
  const change = { function: 'core_notes_delete_notes', arguments: { notes: [1] } };
  assert.match(errorOf(await call(client, 'moodle_call_read_function', change)), /read access/);
  await assert.rejects(call(client, 'moodle_call_destructive_function', change), /not found/);
});

test('by default ordinary changes need no approval and deleting does', async (t) => {
  const text = `contract ${randomUUID()}`;
  t.after(() => deleteNotes(text));
  const client = await overStdio('modern', t, { MOODLE_ACCESS: 'destructive' });
  const note = { userid: STUDENT, courseid: manifest.courseid, publishstate: 'personal', text };
  dataOf(
    await call(client, 'moodle_call_write_function', {
      function: 'core_notes_create_notes',
      arguments: { notes: [note] },
    }),
  );
  const notes = await findNotes(text);
  assert.equal(notes.length, 1);

  const refused = await call(client, 'moodle_call_destructive_function', {
    function: 'core_notes_delete_notes',
    arguments: { notes },
  });
  assert.match(errorOf(refused), /needs approval from a person/);
  assert.deepEqual(await findNotes(text), notes);
});

test('full lists every permitted function as a tool that works', async (t) => {
  const client = await overStdio('modern', t, { MOODLE_SURFACE: 'full' });
  assert.ok((await toolNames(client)).length > 300);
  const result = await call(client, 'moodle_fn_core_course_get_contents', {
    courseid: manifest.courseid,
  });
  assert.ok(Array.isArray(dataOf(result).result));
});

function environment(settings: Settings): Settings {
  const { teacher1 } = manifest.tokens;
  assert.ok(teacher1, 'docker/manifest.json has no such token');
  return { MOODLE_URL: manifest.url, MOODLE_TOKEN: teacher1, ...settings };
}

function overStdio(era: Era, t: TestContext, settings: Settings, person?: Person): Promise<Client> {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [CLI],
    env: environment(settings),
    stderr: 'ignore',
  });
  return connect(t, era, transport, person);
}

async function overHttp(t: TestContext, settings: Settings, person?: Person): Promise<Client> {
  const port = String(await freePort());
  const server = spawn(process.execPath, [CLI, '--transport', 'http', '--http-port', port], {
    env: environment({ ...settings, MOODLE_HTTP_BEARER: BEARER }),
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  const exited = once(server, 'exit');
  t.after(async () => {
    server.kill('SIGTERM');
    await exited;
  });
  const [line] = (await once(createInterface(server.stderr), 'line')) as [string];
  const url = /http:\S+$/.exec(line)?.[0];
  assert.ok(url, line);
  const headers = { Authorization: `Bearer ${BEARER}` };
  const transport = new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers } });
  return connect(t, 'modern', transport, person);
}

const teacher = createTransport({
  url: manifest.url,
  token: new Secret(manifest.tokens.teacher1 ?? ''),
  timeoutMs: 30_000,
  maxConcurrency: 1,
});

/** Asks Moodle itself, so that the server under test is not its own witness. */
async function findNotes(text: string): Promise<number[]> {
  const { personalnotes } = (await teacher.call('core_notes_get_course_notes', {
    courseid: manifest.courseid,
    userid: STUDENT,
  })) as { personalnotes: { id: number; content: string }[] };
  return personalnotes.filter((note) => note.content.includes(text)).map((note) => note.id);
}

async function deleteNotes(text: string): Promise<void> {
  const notes = await findNotes(text);
  if (notes.length > 0) await teacher.call('core_notes_delete_notes', { notes });
}

async function toolNames(client: Client): Promise<string[]> {
  return (await client.listTools()).tools.map((tool) => tool.name);
}

function call(
  client: Client,
  name: string,
  args: Record<string, unknown> = {},
): Promise<CallToolResult> {
  return client.callTool({ name, arguments: args });
}

function dataOf(result: CallToolResult): Record<string, unknown> {
  assert.ok(result.structuredContent && !result.isError, JSON.stringify(result.content));
  return result.structuredContent as Record<string, unknown>;
}

function errorOf(result: CallToolResult): string {
  assert.equal(result.isError, true);
  return JSON.stringify(result.content);
}
