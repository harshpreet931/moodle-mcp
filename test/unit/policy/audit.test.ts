import assert from 'node:assert/strict';
import { mkdtemp, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { collectIds, createAudit } from '../../../src/policy/audit.ts';

test('the audit file gets one JSON line per entry and is private to its owner', async () => {
  const path = join(await mkdtemp(join(tmpdir(), 'audit-')), 'audit.log');
  const audit = createAudit(path);
  const entry = { tool: 't', function: 'f', risk: 'read', outcome: 'ok', durationMs: 1 } as const;
  audit({ ...entry, ids: {} });
  audit({ ...entry, ids: { cmid: [4] } });
  const lines = (await readFile(path, 'utf8')).trimEnd().split('\n');
  const parsed = lines.map((line) => JSON.parse(line) as { time: string; ids: unknown });
  assert.deepEqual(
    parsed.map(({ ids }) => ids),
    [{}, { cmid: [4] }],
  );
  assert.ok(Date.parse(parsed[0]?.time ?? ''));
  assert.equal((await stat(path)).mode & 0o777, 0o600);
});

test('an audit file that cannot be opened fails at start', () => {
  assert.throws(() => createAudit(join(tmpdir(), 'no', 'such', 'directory', 'audit.log')));
});

test('ids are found at any depth; text and grades are not', () => {
  const args = {
    assignmentid: 3,
    grade: 71,
    text: 'secret',
    userid: 'not a number',
    cmids: [7, 8],
    enrolments: [{ userid: 5 }, { userid: 6, idnumber: 9 }],
  };
  assert.deepEqual(collectIds(args), { assignmentid: [3], cmids: [7, 8], userid: [5, 6] });
});

test('ids given as text are recorded as numbers', () => {
  const args = { itemid: '1028', value: '7', idnumber: '8', userids: ['3', 'x'] };
  assert.deepEqual(collectIds(args), { itemid: [1028], userids: [3] });
});

test('a bare list of numbers is recorded: core_notes_delete_notes calls its ids "notes"', () => {
  assert.deepEqual(collectIds({ notes: [4, 5] }), { notes: [4, 5] });
});
