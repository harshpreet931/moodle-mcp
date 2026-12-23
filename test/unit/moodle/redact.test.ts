import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as fc from 'fast-check';
import type { CatalogFile } from '../../../src/catalog/types.ts';
import type { JsonSchema } from '../../../src/json-schema.ts';
import { CREDENTIAL_KEYS, createRedactor } from '../../../src/moodle/redact.ts';
import { Secret } from '../../../src/moodle/secret.ts';

const TOKEN = 'not-a-real-token';
const redact = createRedactor(new Secret(TOKEN));

test('masks credential fields at any depth and keeps everything else', () => {
  assert.deepEqual(
    redact({ userid: 3, tools: [{ name: 'x', secret: 's3', password: '', usepassword: true }] }),
    { userid: 3, tools: [{ name: 'x', secret: '[redacted]', password: '', usepassword: true }] },
  );
});

test('masks a list of credentials', () => {
  assert.deepEqual(redact({ accesstoken: ['one', 'two'] }), {
    accesstoken: ['[redacted]', '[redacted]'],
  });
});

test('the token never survives, wherever it appears', async () => {
  const holder = fc.tuple(fc.string(), fc.string()).map(([a, b]) => `${a}${TOKEN}${b}`);
  await fc.assert(
    fc.property(fc.object({ values: [holder, fc.integer()], maxDepth: 4 }), (value) => {
      assert.ok(!JSON.stringify(redact(value)).includes(TOKEN));
    }),
  );
});

test('turns links that carry a private file key into plain ones', () => {
  const site = 'https://moodle.example';
  assert.equal(
    redact(`<img src="${site}/tokenpluginfile.php/k3y/5/user/icon/f1"> and more`),
    `<img src="${site}/pluginfile.php/5/user/icon/f1"> and more`,
  );
  assert.equal(
    redact(`${site}/tokenpluginfile.php?file=%2F5%2Fuser%2Ficon%2Ff1&amp;token=k3y&amp;x=1`),
    `${site}/pluginfile.php?file=%2F5%2Fuser%2Ficon%2Ff1&amp;token=[redacted]&amp;x=1`,
  );
});

test('every credential-like name in the catalogue is masked or reviewed', () => {
  const reviewedAsHarmless = new Set([
    'browserexamkey',
    'collapsediconkey',
    'completionpass',
    'completionpassgrade',
    'configkey',
    'enableforgotpasswordrecaptcha',
    'forgottenpasswordurl',
    'gradepass',
    'gradetopass',
    // Names of icons, columns and the like. The one login key is in a function that is blocked.
    'key',
    'pass',
    'passwordpolicy',
    'passwordrequired',
    'preferencekey',
    'recaptchapublickey',
    // Names a registration; its secret is reg_password.
    'reg_key',
    'usepassword',
  ]);
  const suspicious = /pass|secret|token|key$|salt/i;
  const path = new URL('../../../catalog/catalog.json', import.meta.url);
  const catalog = JSON.parse(readFileSync(path, 'utf8')) as CatalogFile;

  const names = new Set(catalog.functions.flatMap((fn) => propertyNames(fn.output)));
  const unreviewed = [...names].filter(
    (name) => suspicious.test(name) && !CREDENTIAL_KEYS.has(name) && !reviewedAsHarmless.has(name),
  );

  assert.ok(names.has('userprivateaccesskey'), 'the scan reads real property names');
  assert.deepEqual(unreviewed, []);
});

function propertyNames(schema: JsonSchema | null | undefined): string[] {
  if (!schema) return [];
  const own = Object.entries(schema.properties ?? {});
  return [
    ...own.flatMap(([name, child]) => [name, ...propertyNames(child)]),
    ...propertyNames(schema.items),
  ];
}
