import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { inspect } from 'node:util';
import { ConfigError, loadConfig, type ConfigProblem } from '../../../src/config/load.ts';

const TOKEN = 'made-up-token-for-tests';
const BASIC = { MOODLE_URL: 'https://moodle.example.org', MOODLE_TOKEN: TOKEN };

const dir = await mkdtemp(join(tmpdir(), 'config-'));
after(() => rm(dir, { recursive: true }));

let fileCount = 0;
async function file(content: unknown): Promise<string> {
  const path = join(dir, `${++fileCount}.json`);
  await writeFile(path, typeof content === 'string' ? content : JSON.stringify(content));
  return path;
}

async function failure(
  argv: string[],
  env: Record<string, string | undefined>,
): Promise<ConfigError> {
  try {
    await loadConfig({ argv, env });
  } catch (error) {
    assert.ok(error instanceof ConfigError, String(error));
    return error;
  }
  return assert.fail('expected a ConfigError');
}

async function problems(
  argv: string[],
  env: Record<string, string | undefined>,
): Promise<ConfigProblem[]> {
  return (await failure(argv, env)).problems;
}

test('an address and a token are enough, and give a cautious server', async () => {
  const { config, sources } = await loadConfig({ argv: [], env: BASIC });
  assert.equal(config.site.url, 'https://moodle.example.org');
  assert.equal(config.site.token.reveal(), TOKEN);
  assert.deepEqual(config.policy, {
    access: 'read',
    allow: [],
    deny: [],
    unblock: [],
    confirm: 'risky',
  });
  assert.deepEqual(config.surface, {
    surface: 'hybrid',
    toolsets: ['default'],
    tools: [],
    excludeTools: [],
    maxResultChars: 24_000,
  });
  assert.deepEqual(config.transport, { kind: 'stdio' });
  assert.ok(!('filesRoot' in config));
  assert.equal(sources['site.url'], 'MOODLE_URL');
  assert.equal(sources['policy.access'], 'default');
});

test('flags beat the environment, which beats the profile, the file and defaults', async () => {
  const path = await file({
    site: { timeoutMs: 1000, maxConcurrency: 1 },
    policy: { access: 'destructive', confirm: 'never', deny: ['core_user_*'] },
    surface: { surface: 'full', maxResultChars: 5000 },
    profiles: {
      careful: { policy: { access: 'read', confirm: 'writes' }, surface: { surface: 'curated' } },
    },
  });
  const { config, sources } = await loadConfig({
    argv: ['--config', path, '--profile=careful', '--timeout-ms', '3000'],
    env: { ...BASIC, MOODLE_TIMEOUT_MS: '2000', MOODLE_CONFIRM: 'risky' },
  });

  assert.equal(config.site.timeoutMs, 3000);
  assert.equal(config.policy.confirm, 'risky');
  assert.equal(config.policy.access, 'read');
  assert.equal(config.surface.surface, 'curated');
  assert.deepEqual(config.policy.deny, ['core_user_*']);
  assert.equal(config.surface.maxResultChars, 5000);
  assert.equal(sources['site.timeoutMs'], '--timeout-ms');
  assert.equal(sources['policy.confirm'], 'MOODLE_CONFIRM');
  assert.equal(sources['policy.access'], `profile "careful" in ${path}`);
  assert.equal(sources['policy.deny'], path);
});

test('MOODLE_MCP_CONFIG and MOODLE_PROFILE select the file and profile too', async () => {
  const path = await file({ profiles: { full: { surface: { surface: 'full' } } } });
  const { config } = await loadConfig({
    argv: [],
    env: { ...BASIC, MOODLE_MCP_CONFIG: path, MOODLE_PROFILE: 'full' },
  });
  assert.equal(config.surface.surface, 'full');
});

test('lists and roles are written as text in the environment and as JSON in the file', async () => {
  const fromEnv = await loadConfig({
    argv: ['--deny', 'core_user_*, mod_quiz_start_attempt'],
    env: { ...BASIC, MOODLE_ROLES: 'student=5, editingteacher=3' },
  });
  const path = await file({
    site: { roles: { student: 5, editingteacher: 3 } },
    policy: { deny: ['core_user_*', 'mod_quiz_start_attempt'] },
  });
  const fromFile = await loadConfig({ argv: ['--config', path], env: BASIC });
  for (const { config } of [fromEnv, fromFile]) {
    assert.deepEqual(config.site.roles, { student: 5, editingteacher: 3 });
    assert.deepEqual(config.policy.deny, ['core_user_*', 'mod_quiz_start_attempt']);
  }
});

test('an empty variable counts as unset; an empty flag clears a list', async () => {
  const path = await file({ policy: { allow: ['core_*'], deny: ['core_user_*'] } });
  const { config } = await loadConfig({
    argv: ['--config', path, '--allow='],
    env: { ...BASIC, MOODLE_DENY: '', MOODLE_ACCESS: ' ' },
  });
  assert.deepEqual(config.policy.allow, []);
  assert.deepEqual(config.policy.deny, ['core_user_*']);
  assert.equal(config.policy.access, 'read');
});

test('all problems are reported at once, with source, expectation and nearest name', async () => {
  const path = await file({
    site: { timeoutms: 5 },
    policy: { acess: 'read' },
    surfaces: {},
    profiles: { a: { site: {}, policy: { confirm: 'always' } } },
  });
  const found = await problems(['--config', path, '--toolset', 'courses', '--http-port=70000'], {
    MOODLE_URL: 'http://moodle.example.org',
    MOODLE_ACCESS: 'writ',
    MOODLE_DENNY: 'core_user_*',
  });
  const summary = found.map(({ setting, source, suggestion }) => [setting, source, suggestion]);
  assert.deepEqual(
    new Set(summary.map((row) => row.join(' | '))),
    new Set([
      '--toolset | command line | --toolsets',
      'MOODLE_DENNY | environment | MOODLE_DENY',
      'transport.port | --http-port | ',
      'site.url | MOODLE_URL | ',
      'site.token | not set | ',
      'policy.access | MOODLE_ACCESS | write',
      `site.timeoutms | ${path} | site.timeoutMs`,
      `policy.acess | ${path} | policy.access`,
      `surfaces | ${path} | surface`,
      `profiles.a.site | ${path} | `,
      `policy.confirm | profile "a" in ${path} | `,
    ]),
  );
});

test("variables that belong to Moodle's own tooling are left alone", async () => {
  const env = {
    MOODLE_SRC: '1',
    MOODLE_VERSION: '1',
    MOODLE_USERNAME: '1',
    MOODLE_PASSWORD: '1',
    MOODLE_SITE_NAME: '1',
    MOODLE_DOCKER_DB: '1',
    MOODLE_DOCKER_WEB_PORT: '1',
    MOODLE_DATABASE_HOST: '1',
  };
  await loadConfig({ argv: [], env: { ...env, ...BASIC } });
});

test('secrets are refused as flags and as literals in the file', async () => {
  const path = await file({
    site: { url: 'https://moodle.example.org', token: TOKEN },
    transport: { bearer: TOKEN },
  });
  for (const argv of [['--token', TOKEN], [`--token=${TOKEN}`], ['--tokn', TOKEN], [TOKEN]]) {
    const error = await failure([...argv, '--config', path], {});
    assert.ok(error.problems.length >= 3, error.message);
    assert.ok(!`${error.message}${inspect(error)}`.includes(TOKEN), error.message);
  }
});

test('a secret is never shown, even when it is in the wrong place or the file is broken', async () => {
  const broken = await file(`{"site": {"token": ${TOKEN}}}`);
  const misplaced = await file({ site: { token: { env: TOKEN } }, transport: {} });
  const attempts = [
    failure(['--config', broken], BASIC),
    failure(['--config', misplaced], { MOODLE_URL: BASIC.MOODLE_URL }),
    failure([], { MOODLE_URL: `https://u:${TOKEN}@moodle.example.org`, MOODLE_TOKEN: TOKEN }),
    failure([], { ...BASIC, MOODLE_ACCESS: TOKEN, MOODLE_ROLES: TOKEN, MOODLE_TIMEOUT_MS: TOKEN }),
    failure([], { ...BASIC, MOODLE_TOKEN: `${TOKEN} x` }),
  ];
  for (const error of await Promise.all(attempts)) {
    assert.ok(!`${error.message}${inspect(error)}`.includes(TOKEN), error.message);
  }
  const { config } = await loadConfig({ argv: [], env: BASIC });
  assert.ok(!`${JSON.stringify(config)}${inspect(config, { depth: 9 })}`.includes(TOKEN));
});

test('secrets come from the variable or file they name, relative to the config file', async () => {
  await writeFile(join(dir, 'token'), `${TOKEN}\n`);
  const byFile = await file({ site: { url: BASIC.MOODLE_URL, token: { file: 'token' } } });
  const byName = await file({ site: { url: BASIC.MOODLE_URL, token: { env: 'SCHOOL_TOKEN' } } });
  const loaded = await Promise.all([
    loadConfig({ argv: ['--config', byFile], env: {} }),
    loadConfig({ argv: ['--config', byName], env: { SCHOOL_TOKEN: TOKEN } }),
    loadConfig({
      argv: ['--url', BASIC.MOODLE_URL],
      env: { MOODLE_TOKEN_FILE: join(dir, 'token') },
    }),
    loadConfig({
      argv: ['--token-file', join(dir, 'token')],
      env: { ...BASIC, MOODLE_TOKEN: 'another' },
    }),
  ]);
  for (const { config } of loaded) assert.equal(config.site.token.reveal(), TOKEN);
});

test('two sources of equal rank for one secret are refused rather than guessed', async () => {
  const found = await problems([], { ...BASIC, MOODLE_TOKEN_FILE: '/somewhere' });
  assert.deepEqual(
    found.map(({ setting }) => setting),
    ['site.token'],
  );
});

test('the site address must be https, or http on this machine, and is normalised', async () => {
  const load = async (url: string): Promise<string> =>
    (await loadConfig({ argv: ['--url', url], env: BASIC })).config.site.url;
  assert.equal(await load('https://Example.org/moodle/'), 'https://example.org/moodle');
  assert.equal(await load('http://localhost:8420'), 'http://localhost:8420');
  assert.equal(await load('http://[::1]/'), 'http://[::1]');
  for (const url of [
    'http://moodle.example.org',
    'http://localhost.example.org',
    'https://user@example.org',
    'https://example.org/?a=1',
    'https://example.org/#top',
    'ftp://localhost',
    'https://example.org/index.php',
    'https://example.org/moodle/login/index.php/',
    'moodle.example.org',
  ]) {
    await assert.rejects(load(url), ConfigError, url);
  }
});

test('HTTP on this machine needs no bearer', async () => {
  const { config } = await loadConfig({
    argv: ['--transport', 'http', '--files-root', '/srv/files'],
    env: BASIC,
  });
  assert.deepEqual(config.transport, {
    kind: 'http',
    host: '127.0.0.1',
    port: 3000,
    allowedHosts: [],
    allowedOrigins: [],
  });
  assert.equal(config.filesRoot, '/srv/files');
});

test('HTTP on another address needs a bearer and refuses filesRoot', async () => {
  const argv = ['--transport', 'http', '--http-host', '0.0.0.0'];
  const env = { ...BASIC, MOODLE_FILES_ROOT: '/srv/files' };
  assert.deepEqual(
    (await problems(argv, env)).map(({ setting }) => setting),
    ['transport.bearer', 'filesRoot'],
  );
  const { config } = await loadConfig({ argv, env: { ...BASIC, MOODLE_HTTP_BEARER: 'made-up' } });
  assert.ok(config.transport.kind === 'http');
  assert.equal(config.transport.bearer?.reveal(), 'made-up');
});

test('naming another host or web page needs a bearer too, even an empty variable for it', async () => {
  const env = { ...BASIC, MOODLE_HTTP_BEARER: '' };
  for (const other of [
    ['--http-allowed-hosts', 'mcp.example.org'],
    ['--http-allowed-origins', 'https://app.example.org'],
  ]) {
    const found = await problems(['--transport', 'http', ...other], env);
    assert.deepEqual(
      found.map(({ setting }) => setting),
      ['transport.bearer'],
    );
  }
});

test('allowed hosts and origins must be exact', async () => {
  const load = (hosts: string, origins: string): Promise<unknown> =>
    loadConfig({
      argv: ['--http-allowed-hosts', hosts, '--http-allowed-origins', origins],
      env: BASIC,
    });
  await load('mcp.example.org,[::1]', 'https://app.example.org');
  await assert.rejects(load('mcp.example.org:3000', 'https://app.example.org'), ConfigError);
  await assert.rejects(load('mcp.example.org', '*'), ConfigError);
  await assert.rejects(load('mcp.example.org', 'https://app.example.org/'), ConfigError);
});

test('a flag needs a value and may be given once', async () => {
  const found = await problems(['--access', '--deny', 'a', '--deny', 'b'], BASIC);
  assert.deepEqual(
    found.map(({ setting }) => setting),
    ['--access', '--deny'],
  );
});

test('a profile must exist', async () => {
  const path = await file({ profiles: { teacher: {} } });
  const [found] = await problems(['--config', path, '--profile', 'teachr'], BASIC);
  assert.equal(found?.setting, 'profile');
  assert.equal(found?.suggestion, 'teacher');
  assert.equal((await problems(['--profile', 'teacher'], BASIC))[0]?.setting, 'profile');
});
