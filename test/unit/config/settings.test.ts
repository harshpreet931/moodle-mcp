import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../../../src/config/load.ts';
import { configSchema, describeSettings } from '../../../src/config/settings.ts';

const root = new URL('../../../', import.meta.url);
const env = { SCHOOL_MOODLE_TOKEN: 'made-up-token', SCHOOL_MCP_BEARER: 'made-up-bearer' };
const load = (name: string): ReturnType<typeof loadConfig> =>
  loadConfig({ argv: ['--config', fileURLToPath(new URL(`examples/${name}`, root))], env });

test('the committed config.schema.json is current', async () => {
  const committed: unknown = JSON.parse(
    await readFile(new URL('config.schema.json', root), 'utf8'),
  );
  assert.deepEqual(
    committed,
    configSchema(),
    'write configSchema() from src/config/settings.ts to config.schema.json',
  );
});

test('the minimal example loads and leaves the rest at defaults', async () => {
  const { sources } = await load('minimal.json');
  const chosen = Object.entries(sources).filter(([, source]) => source.endsWith('minimal.json'));
  assert.deepEqual(
    chosen.map(([setting]) => setting),
    ['site.url', 'site.token'],
  );
});

test('the full example loads and shows every setting the file accepts', async () => {
  const { sources } = await load('full.json');
  const missing = Object.entries(sources).filter(
    ([setting, source]) =>
      setting !== 'config' && setting !== 'profile' && !source.endsWith('full.json'),
  );
  assert.deepEqual(missing, []);
});

test('help names every way to give a setting, and says a secret has no flag', () => {
  const help = describeSettings();
  for (const name of [
    '--access',
    'MOODLE_ACCESS',
    'policy.access',
    '--token-file',
    'MOODLE_TOKEN',
    'MOODLE_MCP_CONFIG',
  ]) {
    assert.ok(help.includes(name), name);
  }
  assert.doesNotMatch(help, /--token\b(?!-)/);
  assert.doesNotMatch(help, /--http-bearer/);
});
