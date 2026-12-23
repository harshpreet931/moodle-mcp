import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { type TestContext, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { freePort } from '../../support/free-port.ts';

const CLI = fileURLToPath(new URL('../../../src/cli.ts', import.meta.url));
const TOKEN = 'not-a-real-token';

interface Run {
  code: number | null;
  stdout: string;
  stderr: string;
}

function start(args: string[], env: Record<string, string>) {
  // The environment is replaced, so that settings of whoever runs the tests have no effect.
  const child = spawn(process.execPath, [CLI, ...args], { env });
  const output = { stdout: '', stderr: '' };
  child.stdout.on('data', (chunk) => (output.stdout += String(chunk)));
  child.stderr.on('data', (chunk) => (output.stderr += String(chunk)));
  const finished = once(child, 'close').then(([code]): Run => ({
    code: code as number,
    ...output,
  }));
  return { child, finished };
}

function run(args: string[], env: Record<string, string> = {}): Promise<Run> {
  const { child, finished } = start(args, env);
  child.stdin.end();
  return finished;
}

/** Answers the one call that starting needs. */
async function fakeMoodle(t: TestContext, answer: Record<string, unknown> = {}) {
  const moodle = createServer((req, res) => {
    req.resume();
    res.setHeader('Content-Type', 'application/json');
    res.end(
      JSON.stringify({
        sitename: 'Test School',
        username: 'teacher1',
        firstname: 'Terry',
        lastname: 'Teacher',
        fullname: 'Terry Teacher',
        userid: 2,
        release: '5.1 (Build: 20251006)',
        version: '2025100600',
        siteurl: 'http://127.0.0.1',
        downloadfiles: 1,
        uploadfiles: 1,
        userissiteadmin: false,
        functions: [{ name: 'core_webservice_get_site_info', version: '1' }],
        ...answer,
      }),
    );
  });
  moodle.listen(0, '127.0.0.1');
  await once(moodle, 'listening');
  t.after(() => moodle.close());
  const { port } = moodle.address() as AddressInfo;
  return { MOODLE_URL: `http://127.0.0.1:${port}`, MOODLE_TOKEN: TOKEN };
}

test('--help lists the commands and the settings', async () => {
  const { code, stdout } = await run(['--help']);
  assert.equal(code, 0);
  assert.match(stdout, /doctor/);
  assert.match(stdout, /MOODLE_URL/);
});

test('--version prints only the version', async () => {
  const { code, stdout } = await run(['--version']);
  assert.equal(code, 0);
  assert.match(stdout, /^\d+\.\d+\.\d+\n$/);
});

test('an unknown command is a usage error', async () => {
  const { code, stderr } = await run(['docter']);
  assert.equal(code, 2);
  assert.match(stderr, /no command "docter"/);
});

test('starting without settings names what is missing and leaves stdout alone', async () => {
  const { code, stdout, stderr } = await run([]);
  assert.equal(code, 2);
  assert.equal(stdout, '');
  assert.match(stderr, /site\.url/);
  assert.match(stderr, /site\.token/);
  assert.doesNotMatch(stderr, /\n\s+at /);
});

test('config shows values with their source and masks secrets', async () => {
  const { code, stdout } = await run(['config', '--access', 'write'], {
    MOODLE_URL: 'https://moodle.example.org',
    MOODLE_TOKEN: TOKEN,
  });
  assert.equal(code, 0);
  assert.match(stdout, /site\.url = "https:\/\/moodle\.example\.org" {2}\(MOODLE_URL\)/);
  assert.match(stdout, /policy\.access = "write" {2}\(--access\)/);
  assert.match(stdout, /site\.token = "\[redacted\]"/);
  assert.doesNotMatch(stdout, new RegExp(TOKEN));
});

test('doctor describes the connection and warns about an administrator token', async (t) => {
  const env = await fakeMoodle(t, { userissiteadmin: true });
  const { code, stdout, stderr } = await run(['doctor'], env);
  assert.equal(code, 0, stderr);
  assert.match(stdout, /Test School/);
  assert.match(stdout, /teacher1/);
  assert.match(stdout, /site +1 of 1/);
  assert.match(stdout, /site administrator/);
  assert.doesNotMatch(stdout + stderr, new RegExp(TOKEN));
});

test('doctor names what the web service lacks', async (t) => {
  const env = await fakeMoodle(t, { downloadfiles: 0, release: '4.5.2 (Build: 20250210)' });
  const { stdout } = await run(['doctor'], env);
  assert.match(stdout, /moodle_list_quizzes: .*mod_quiz_get_quizzes_by_courses/);
  assert.match(stdout, /"Can download files"/);
  assert.match(stdout, /Moodle 4\.5/);
});

test('doctor explains what to check when Moodle refuses the first call', async (t) => {
  const env = await fakeMoodle(t, {
    exception: 'core\\exception\\moodle_exception',
    errorcode: 'accessexception',
    message: 'Access control exception',
  });
  const { code, stderr } = await run(['doctor'], env);
  assert.equal(code, 1);
  assert.match(stderr, /Access control exception/);
  for (const check of [/core_webservice_get_site_info/, /expired/, /rest:use/, /authorised/]) {
    assert.match(stderr, check);
  }
});

test('doctor reports a rejected token without a stack trace', async (t) => {
  const env = await fakeMoodle(t, {
    exception: 'core\\exception\\moodle_exception',
    errorcode: 'invalidtoken',
    message: 'Invalid token - token not found',
  });
  const { code, stdout, stderr } = await run(['doctor'], env);
  assert.equal(code, 1);
  assert.equal(stdout, '');
  assert.match(stderr, /token/i);
  assert.doesNotMatch(stderr, /\n\s+at /);
});

test('serve answers a client over stdio', async (t) => {
  const env = await fakeMoodle(t);
  const client = new Client({ name: 'test', version: '0' });
  const strayOutput: Error[] = [];
  client.onerror = (error) => strayOutput.push(error);
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [CLI], env }));
  t.after(() => client.close());
  const result = await client.callTool({ name: 'moodle_get_site_info', arguments: {} });
  assert.match(JSON.stringify(result.structuredContent), /Test School/);
  assert.deepEqual(strayOutput, []);
});

test('serve over http says where it listens and stops when asked', async (t) => {
  const env = await fakeMoodle(t);
  const port = await freePort();
  const { child, finished } = start(['--transport', 'http', '--http-port', String(port)], env);
  t.after(() => child.kill('SIGKILL'));
  await once(child.stderr, 'data');
  const health = await fetch(`http://127.0.0.1:${port}/healthz`);
  assert.equal(health.status, 200);
  child.kill('SIGTERM');
  const { code, stderr } = await finished;
  assert.equal(code, 0);
  assert.match(stderr, /No bearer is set/);
  assert.match(stderr, new RegExp(`http://127\\.0\\.0\\.1:${port}/mcp`));
});
