import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  fileFailure,
  functionFailure,
  redirected,
  unusableAnswer,
} from '../../../src/moodle/errors.ts';
import { CRASH } from '../../../src/moodle/types.ts';
import type { MoodleErrorKind } from '../../../src/moodle/types.ts';

const exception = (errorcode: string, message = 'Localised text') => ({
  exception: 'core\\exception\\moodle_exception',
  errorcode,
  message,
});

test('maps error codes to kinds', () => {
  const expected: Record<string, MoodleErrorKind> = {
    invalidtoken: 'auth',
    wsaccessusersuspended: 'auth',
    accessexception: 'unavailable_function',
    nopermissions: 'permission',
    nopermissiontoviewgrades: 'permission',
    requireloginerror: 'permission',
    accessdenied: 'permission',
    cannotviewreport: 'permission',
    invalidparameter: 'invalid_arguments',
    invalidrecordunknown: 'not_found',
    sitepolicynotagreed: 'user_action_required',
    forcepasswordchangenotice: 'user_action_required',
    usernotfullysetup: 'user_action_required',
    sitemaintenance: 'maintenance',
    upgraderunning: 'maintenance',
    somethingelse: 'moodle',
  };
  for (const [code, kind] of Object.entries(expected)) {
    const error = functionFailure(exception(code), true);
    assert.equal(error?.kind, kind, code);
    assert.equal(error?.code, code);
    assert.equal(error?.message, 'Localised text');
  }
  assert.equal(functionFailure(exception('constructor'), true)?.kind, 'moodle');
});

test('ordinary results are not errors, even with error-like fields', () => {
  for (const body of [null, [], 3, { error: 'x', errorcode: 'y' }, { exception: null }]) {
    assert.equal(functionFailure(body, true), undefined);
  }
});

test('file endpoints report errors in their own shape', () => {
  const body = { error: 'No such file', errorcode: 'filenotfound', debuginfo: null };
  const error = fileFailure(body, true);
  assert.equal(error?.kind, 'not_found');
  assert.equal(error?.message, 'No such file');
  assert.equal(fileFailure([{ filename: 'a.txt' }], true), undefined);
});

test('debug details never reach the message', () => {
  const debuginfo = 'SELECT * FROM mdl_user WHERE id = 3';
  const body = { ...exception('invalidrecord', `No record (${debuginfo})`), debuginfo };
  assert.equal(functionFailure(body, true)?.message, 'No record');
});

test('a PHP crash is reported without its message, which can show server paths', () => {
  const error = functionFailure(
    { exception: 'TypeError', message: 'called in /var/www/html/x.php on line 3' },
    false,
  );
  assert.equal(error?.kind, 'moodle');
  assert.doesNotMatch(error?.message ?? '', /var\/www/);
  assert.equal(error?.outcomeUnknown, true);
  assert.equal(error?.code, CRASH);
});

test('only failures that can follow a completed write leave the outcome unknown', () => {
  assert.equal(functionFailure(exception('invalidresponse'), false)?.outcomeUnknown, true);
  assert.equal(functionFailure(exception('invalidresponse'), true)?.outcomeUnknown, false);
  assert.equal(functionFailure(exception('nopermissions'), false)?.outcomeUnknown, false);
});

test('answers that are not from the web service are explained by status and body', () => {
  const cases: [number, string, MoodleErrorKind, boolean][] = [
    [403, '', 'misconfigured_site', false],
    [404, '<html>Not Found</html>', 'misconfigured_site', false],
    [503, '<html>Maintenance</html>', 'maintenance', true],
    [502, '<html>Bad gateway</html>', 'moodle', true],
    [200, '', 'moodle', true],
    [200, '<!DOCTYPE html><title>Welcome</title>', 'misconfigured_site', true],
    [200, '<?xml version="1.0"?><EXCEPTION class="x"/>', 'invalid_arguments', false],
  ];
  for (const [status, text, kind, outcomeUnknown] of cases) {
    const error = unusableAnswer(status, text, false);
    assert.equal(error.kind, kind, `${status} ${text}`);
    assert.equal(error.outcomeUnknown, outcomeUnknown, `${status} ${text}`);
    assert.equal(unusableAnswer(status, text, true).outcomeUnknown, false);
  }
});

test('a redirect names the address the site wants to be reached at', () => {
  const requested = 'http://127.0.0.1/webservice/rest/server.php';
  const moved = redirected(requested, 'https://moodle.example/lms/webservice/rest/server.php');
  assert.equal(moved.kind, 'misconfigured_site');
  assert.match(moved.hint ?? '', /https:\/\/moodle\.example\/lms(?!\/webservice)/);

  const elsewhere = redirected(requested, 'https://sso.example/login?state=private');
  assert.match(elsewhere.message, /https:\/\/sso\.example/);
  assert.doesNotMatch(elsewhere.message + elsewhere.hint, /private/);

  assert.equal(redirected(requested, null).kind, 'misconfigured_site');
});

test('a message that says nothing is replaced, and markup is removed', () => {
  const messageOf = (text: string) =>
    functionFailure(exception('nopermission', text), true)?.message;
  for (const useless of ['error/nopermission', 'Cannot find {$a}', '', '<br />']) {
    assert.equal(messageOf(useless), 'Moodle refused this: nopermission.');
  }
  assert.equal(
    messageOf('<div class="alert">The <b>name</b> is\n too long</div>'),
    'The name is too long',
  );
  assert.equal(messageOf('a < b and and/or'), 'a < b and and/or');
});
