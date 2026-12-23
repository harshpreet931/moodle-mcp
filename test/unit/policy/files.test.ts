import assert from 'node:assert/strict';
import fs, { mkdir, mkdtemp, readFile, realpath, symlink, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { test } from 'node:test';
import { openFiles, safeName } from '../../../src/policy/files.ts';

async function setup() {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'files-')));
  const root = join(base, 'root');
  await mkdir(join(root, 'sub'), { recursive: true });
  await writeFile(join(base, 'secret.txt'), 'secret');
  await writeFile(join(root, 'sub', 'essay.txt'), 'essay');
  return { base, root, files: await openFiles(root) };
}

test('reads files inside the directory by relative or absolute path', async () => {
  const { root, files } = await setup();
  for (const path of ['sub/essay.txt', join(root, 'sub', 'essay.txt')]) {
    const { name, data } = await files.read(path);
    assert.deepEqual([name, Buffer.from(data).toString()], ['essay.txt', 'essay']);
  }
});

test('nothing outside the directory can be read', async () => {
  const { base, root, files } = await setup();
  await symlink(join(base, 'secret.txt'), join(root, 'link.txt'));
  await symlink(base, join(root, 'up'));
  await mkdir(join(base, 'root-other'));
  await writeFile(join(base, 'root-other', 'a.txt'), 'x');
  const escapes = [
    '../secret.txt',
    'sub/../../secret.txt',
    join(base, 'secret.txt'),
    'link.txt',
    'up/secret.txt',
    '../root-other/a.txt',
    '.',
    'sub',
    'missing.txt',
  ];
  for (const path of escapes) {
    await assert.rejects(files.read(path), { kind: 'not_found' }, path);
  }
});

test('a directory that does not exist is named', async () => {
  const { root } = await setup();
  for (const path of [join(root, 'missing'), join(root, 'sub', 'essay.txt')]) {
    await assert.rejects(openFiles(path), (error: Error) => {
      return error.message.includes('files-root') && error.message.includes(path);
    });
  }
});

test('a file that is swapped for one outside while it is opened is refused', async (t) => {
  const { base, files } = await setup();
  const open = fs.open;
  t.mock.method(fs, 'open', async (...args: Parameters<typeof fs.open>) => {
    t.mock.restoreAll();
    return open(join(base, 'secret.txt'), args[1]);
  });
  syncBuiltinESMExports();
  t.after(() => syncBuiltinESMExports());
  await assert.rejects(files.read('sub/essay.txt'), { kind: 'not_found' });
});

test('saving never overwrites and never leaves the directory', async () => {
  const { base, root, files } = await setup();
  await symlink(join(base, 'secret.txt'), join(root, 'report.pdf'));
  const { path } = await files.create('../../report.pdf', Buffer.from('new'));
  assert.equal(dirname(path), root);
  assert.equal(basename(path), 'report (1).pdf');
  assert.equal(await readFile(path, 'utf8'), 'new');
  assert.equal(await readFile(join(base, 'secret.txt'), 'utf8'), 'secret');
});

test('file names from Moodle are reduced to ordinary names', () => {
  assert.equal(safeName('Résumé 2.pdf'), 'Résumé 2.pdf');
  assert.equal(safeName('..\\..\\.bashrc'), 'bashrc');
  assert.equal(safeName('a\u0000b\u202Efdp.exe'), 'abfdp.exe');
  for (const empty of ['', '..', '/', 'x/', '\n']) assert.equal(safeName(empty), 'file');
  const long = safeName(`${'語'.repeat(500)}.pdf`);
  assert.ok(Buffer.byteLength(long) < 240 && long.endsWith('.pdf'));
});
