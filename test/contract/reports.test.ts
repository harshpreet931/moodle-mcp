import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { toolset } from '../../src/tools/toolsets/reports.ts';
import { personasOf } from './personas.ts';

interface Reports {
  items: { report_id: number; name: string; about: string }[];
}

interface Rows {
  name: string;
  columns: string[];
  items: (string | null)[][];
  total: number;
}

const COMPOSE = fileURLToPath(new URL('../../docker/compose.yml', import.meta.url));

/** Reports cannot be made over web services. */
function php(code: string): string {
  const script = `<?php define('CLI_SCRIPT', true); require('/var/www/html/config.php');
    \\core\\session\\manager::set_user(get_admin()); ${code}`;
  const args = ['compose', '-f', COMPOSE, 'exec', '-T', 'web', 'php'];
  const { status, stdout, stderr } = spawnSync('docker', args, { input: script, encoding: 'utf8' });
  assert.equal(status, 0, stderr + stdout);
  return stdout.trim();
}

const { use, refusal } = personasOf(toolset);
const name = `CT_reports_${Date.now()} A & B`;

describe('report tools', () => {
  let report = 0;

  before(() => {
    report = Number(
      php(`$report = \\core_reportbuilder\\local\\helpers\\report::create_report((object) [
        'name' => '${name}', 'source' => \\core_user\\reportbuilder\\datasource\\users::class,
      ]);
      echo $report->get('id');`),
    );
  });

  after(() => {
    if (report) php(`\\core_reportbuilder\\local\\helpers\\report::delete_report(${report});`);
  });

  it('lists and runs a report for an administrator', async () => {
    const { items } = await use<Reports>('admin', 'moodle_list_reports', {});
    const listed = items.find(({ report_id }) => report_id === report);
    assert.equal(listed?.name, name);
    assert.equal(listed?.about, 'Users');

    const rows = await use<Rows>('admin', 'moodle_run_report', { report_id: report });
    assert.equal(rows.name, name);
    assert.ok(rows.total > 0);
    assert.ok(rows.items.every((row) => row.length === rows.columns.length));
    const username = rows.columns.indexOf('Username');
    assert.ok(rows.items.some((row) => row[username] === 'teacher1'));
  });

  it('keeps the report from others', async () => {
    const { items } = await use<Reports>('teacher1', 'moodle_list_reports', {});
    assert.ok(!items.some(({ report_id }) => report_id === report));
    const text = await refusal('teacher1', 'moodle_run_report', { report_id: report });
    assert.match(text, /report/i);
  });
});
