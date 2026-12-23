import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { createTransport } from '../../src/moodle/client.ts';
import { Secret } from '../../src/moodle/secret.ts';
import { loadSiteInfo } from '../../src/moodle/site.ts';
import type { MoodleTransport } from '../../src/moodle/types.ts';
import { manifest } from './manifest.ts';

const NO_SUCH_ID = 999_999;

function connect(token: string | undefined, overrides: { url?: string; timeoutMs?: number } = {}) {
  assert.ok(token, 'docker/manifest.json has no such token');
  return createTransport({
    url: manifest.url,
    token: new Secret(token),
    timeoutMs: 30_000,
    maxConcurrency: 4,
    ...overrides,
  });
}

const student = connect(manifest.tokens.student1);
const admin = connect(manifest.tokens.admin);

const fails = (promise: Promise<unknown>, kind: string, code?: string) =>
  assert.rejects(promise, { name: 'MoodleError', kind, ...(code && { code }) });

test('site information describes the token, without its secrets', async () => {
  const info = await loadSiteInfo(student);
  assert.equal(info.userId, manifest.users.student1);
  assert.equal(info.username, 'student1');
  assert.equal(info.isSiteAdmin, false);
  assert.ok(info.functions.has('core_webservice_get_site_info'));
  assert.ok(info.canUpload && info.canDownload);
  assert.equal((await loadSiteInfo(admin)).isSiteAdmin, true);

  const raw = await admin.call('core_webservice_get_site_info', {}, { readOnly: true });
  assert.ok(typeof raw === 'object' && raw !== null && 'userprivateaccesskey' in raw);
  assert.equal(raw.userprivateaccesskey, '[redacted]');
});

test('Moodle errors get the right kind', async () => {
  const contents = 'core_course_get_contents';
  await fails(connect('wrong').call(contents, { courseid: 2 }), 'auth', 'invalidtoken');
  await fails(student.call(contents, { courseid: 'x' }), 'invalid_arguments', 'invalidparameter');
  await fails(student.call(contents, { courseid: NO_SUCH_ID }), 'not_found');
  await fails(student.call('core_no_such_function', {}), 'not_found', 'invalidrecordunknown');
  await fails(
    student.call('core_enrol_get_enrolled_users', { courseid: 1 }),
    'permission',
    'nopermissions',
  );
});

test('site and network problems get the right kind', async () => {
  const siteInfo = (transport: MoodleTransport) =>
    transport.call('core_webservice_get_site_info', {}, { readOnly: true });
  const token = manifest.tokens.student1;

  const otherAddress = manifest.url.replace('localhost', '127.0.0.1');
  await assert.rejects(siteInfo(connect(token, { url: otherAddress })), {
    kind: 'misconfigured_site',
    hint: `The operator must set the site URL to ${manifest.url}`,
  });
  await fails(siteInfo(connect(token, { url: `${manifest.url}/nowhere` })), 'misconfigured_site');
  await fails(siteInfo(connect(token, { url: 'http://127.0.0.1:9' })), 'network');
  await fails(siteInfo(connect(token, { timeoutMs: 1 })), 'network');

  const signal = AbortSignal.abort();
  await fails(student.call('core_webservice_get_site_info', {}, { signal }), 'cancelled');
});

test('Moodle understands nested arguments', async () => {
  const courses = await admin.call('core_course_get_courses', { options: { ids: [2] } });
  assert.ok(Array.isArray(courses));
  assert.deepEqual(
    courses.map((course: { id: number }) => course.id),
    [2],
  );
});

test('a file can be uploaded, stored and downloaded unchanged', async (t) => {
  const name = `contract é ${randomUUID()}.txt`;
  const data = Buffer.from('línea 1\nline 2\0');
  t.after(() => deletePrivateFile(name));

  const uploaded = await student.upload({ name, data });
  assert.equal(uploaded.filename, name);
  assert.equal(uploaded.size, data.length);
  await fails(
    student.upload({ name, data, itemId: uploaded.itemId }),
    'invalid_arguments',
    'filenameexist',
  );

  const stored = await student.call('core_user_add_user_private_files', {
    draftid: uploaded.itemId,
  });
  assert.equal(stored, null);

  const url = await privateFileUrl(name);
  const file = await student.download(url, { maxBytes: 1_000 });
  assert.equal(file.filename, name);
  assert.equal(file.mimeType, 'text/plain');
  assert.deepEqual(Buffer.from(file.data), data);

  await fails(student.download(url, { maxBytes: 3 }), 'result_too_large');
  await fails(student.download(`${url}.gone`, { maxBytes: 1_000 }), 'not_found', 'filenotfound');
  await fails(connect('wrong').download(url, { maxBytes: 1_000 }), 'auth', 'invalidtoken');
});

async function privateFileUrl(name: string): Promise<string> {
  const { files } = (await student.call('core_files_get_files', {
    contextid: -1,
    contextlevel: 'user',
    instanceid: manifest.users.student1,
    component: 'user',
    filearea: 'private',
    itemid: 0,
    filepath: '/',
    filename: '',
  })) as { files: { filename: string; url: string }[] };
  const file = files.find((candidate) => candidate.filename === name);
  assert.ok(file, 'the uploaded file is in the private files');
  return file.url;
}

async function deletePrivateFile(filename: string): Promise<void> {
  const { draftitemid } = (await student.call(
    'core_user_prepare_private_files_for_edition',
    {},
  )) as { draftitemid: number };
  await student.call('core_files_delete_draft_files', {
    draftitemid,
    files: [{ filepath: '/', filename }],
  });
  await student.call('core_user_update_private_files', { draftitemid });
}
