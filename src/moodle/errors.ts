import { CRASH, MoodleError } from './types.ts';
import type { MoodleErrorKind } from './types.ts';
import { parseUrl } from './url.ts';

interface Meaning {
  kind: MoodleErrorKind;
  hint: string;
}

const AUTH: Meaning = {
  kind: 'auth',
  hint: 'The operator must check the Moodle token and its user account. Retrying will not help.',
};
const PERMISSION: Meaning = {
  kind: 'permission',
  hint: 'The Moodle user of this server lacks this permission. Retrying will not help.',
};
const NO_ENTRY: Meaning = {
  kind: 'permission',
  hint: 'The Moodle user is not enrolled, or the course or activity is hidden or restricted.',
};
const NOT_FOUND: Meaning = {
  kind: 'not_found',
  hint: 'Check the ids: look them up instead of guessing. The site may also lack this function.',
};
const USER_ACTION: Meaning = {
  kind: 'user_action_required',
  hint: 'The Moodle user must log in to the site in a browser and complete what it asks for.',
};
const MAINTENANCE: Meaning = {
  kind: 'maintenance',
  hint: 'The site is temporarily closed. Try again later.',
};

// Codes, never messages or exception classes: messages are translated and classes were renamed.
const MEANINGS: ReadonlyMap<string, Meaning> = new Map([
  ['invalidtoken', AUTH],
  [
    'accessexception',
    {
      kind: 'unavailable_function',
      hint:
        "This operation is probably not in the token's web service. Otherwise the token expired, " +
        'is limited to other IP addresses, or its user lacks webservice/rest:use.',
    },
  ],
  ['accessdenied', PERMISSION],
  ['cannotviewprofile', PERMISSION],
  ['cannotviewreport', PERMISSION],
  ['noguest', PERMISSION],
  ['usernotincourse', PERMISSION],
  ['requireloginerror', NO_ENTRY],
  ['errorcoursecontextnotvalid', NO_ENTRY],
  ['coursehidden', PERMISSION],
  ['restrictedcontextexception', PERMISSION],
  [
    'invalidparameter',
    {
      kind: 'invalid_arguments',
      hint:
        'Moodle does not say which argument is wrong. Compare all of them with the schema, which ' +
        'can differ on another version of Moodle than the one it was made from.',
    },
  ],
  [
    'missingparam',
    { kind: 'invalid_arguments', hint: 'The request may be larger than the site accepts.' },
  ],
  ['filenotfound', NOT_FOUND],
  ['cannotfindcourse', NOT_FOUND],
  ['invalidcourseid', NOT_FOUND],
  ['invalidcoursemodule', NOT_FOUND],
  ['invaliddiscussionid', NOT_FOUND],
  ['invalidgroupid', NOT_FOUND],
  ['invalidpostid', NOT_FOUND],
  ['invalidrecord', NOT_FOUND],
  ['invalidrecordunknown', NOT_FOUND],
  ['invaliduser', NOT_FOUND],
  ['invaliduserid', NOT_FOUND],
  ['sitepolicynotagreed', USER_ACTION],
  ['forcepasswordchangenotice', USER_ACTION],
  ['nopasswordchangeforced', USER_ACTION],
  ['usernotfullysetup', USER_ACTION],
  ['sitemaintenance', MAINTENANCE],
  ['upgraderunning', MAINTENANCE],
]);

/** The error in a function's JSON answer, which Moodle sends with HTTP 200. */
export function functionFailure(body: unknown, readOnly: boolean): MoodleError | undefined {
  if (!isRecord(body) || typeof body.exception !== 'string') return undefined;
  if (typeof body.errorcode !== 'string') {
    return new MoodleError('moodle', 'Moodle failed with an internal error.', {
      code: CRASH,
      hint: "The cause is in the site's server log.",
      outcomeUnknown: !readOnly,
    });
  }
  return reported(body.errorcode, body.message, body.debuginfo, readOnly);
}

/** The error in a JSON answer of upload.php or pluginfile.php. */
export function fileFailure(body: unknown, readOnly: boolean): MoodleError | undefined {
  if (!isRecord(body) || typeof body.errorcode !== 'string' || !('error' in body)) return undefined;
  return reported(body.errorcode, body.error, body.debuginfo, readOnly);
}

function reported(
  code: string,
  message: unknown,
  debuginfo: unknown,
  readOnly: boolean,
): MoodleError {
  const meaning = meaningOf(code);
  const text = readable(withoutDebugInfo(message, debuginfo));
  return new MoodleError(meaning?.kind ?? 'moodle', text ?? `Moodle refused this: ${code}.`, {
    code,
    ...(meaning && { hint: meaning.hint }),
    // Moodle checks its own result only after the function has run.
    outcomeUnknown: !readOnly && code === 'invalidresponse',
  });
}

function meaningOf(code: string): Meaning | undefined {
  if (code.startsWith('wsaccessuser')) return AUTH;
  if (code.startsWith('nopermission')) return PERMISSION;
  return MEANINGS.get(code);
}

/** With developer debugging on, Moodle appends the debug details to the message itself. */
function withoutDebugInfo(message: unknown, debuginfo: unknown): string {
  if (typeof message !== 'string') return '';
  if (typeof debuginfo !== 'string' || debuginfo === '') return message;
  return message.replaceAll(` (${debuginfo})`, '').replaceAll(debuginfo, '').trim();
}

/** Undefined for what says nothing: the key of a missing text, or a text without its details. */
function readable(message: string): string | undefined {
  const text = message
    .replaceAll(/<\/?[a-z][^<>]*>/gi, ' ')
    .replaceAll(/\s+/g, ' ')
    .trim();
  const isKey = /^[a-z_]+\/\w+$/.test(text);
  return text === '' || isKey || text.includes('{$a') ? undefined : text;
}

/** For answers that are not what the endpoint sends: error pages, proxies, crashes. */
export function unusableAnswer(status: number, text: string, readOnly: boolean): MoodleError {
  const outcomeUnknown = !readOnly;
  if (status === 503) {
    return new MoodleError('maintenance', 'The site is unavailable (HTTP 503).', {
      hint: MAINTENANCE.hint,
      outcomeUnknown,
    });
  }
  if (status >= 500) {
    return new MoodleError('moodle', `The site failed with HTTP ${status}.`, {
      hint: "The cause is in the site's server log.",
      outcomeUnknown,
    });
  }
  if (status === 403 && text === '') {
    return new MoodleError(
      'misconfigured_site',
      'Web services or the REST protocol are disabled.',
      {
        hint: 'A site administrator must enable both under Server > Web services.',
      },
    );
  }
  if (status >= 400) {
    return new MoodleError('misconfigured_site', `The site refused the request: HTTP ${status}.`, {
      hint: 'The operator must check the site URL and any proxy or firewall in front of the site.',
    });
  }
  if (text === '') {
    return new MoodleError('moodle', 'Moodle sent an empty answer.', {
      hint: "The cause is in the site's server log.",
      outcomeUnknown,
    });
  }
  // Moodle answers in XML when it did not see our format field: PHP discards an oversized body.
  if (text.includes('<EXCEPTION')) {
    return new MoodleError('invalid_arguments', 'The request is larger than the site accepts.', {
      hint: 'Send less in one call.',
    });
  }
  return new MoodleError('misconfigured_site', 'The site sent a page instead of data.', {
    hint: 'The operator must check that the site URL is right and no upgrade is in progress.',
    outcomeUnknown,
  });
}

/** Moodle redirects any request that does not use its configured address. */
export function redirected(requestUrl: string, location: string | null): MoodleError {
  const target = location === null ? null : parseUrl(location, requestUrl);
  if (!target) {
    return new MoodleError('misconfigured_site', 'The site answered with a redirect.', {
      hint: 'The operator must check the site URL.',
    });
  }
  const { pathname } = new URL(requestUrl);
  const script = pathname.slice(pathname.search(/\/(webservice|pluginfile\.php)\b/));
  const address = target.pathname.endsWith(script)
    ? target.origin + target.pathname.slice(0, -script.length)
    : undefined;
  return new MoodleError('misconfigured_site', `The site redirected to ${target.origin}.`, {
    hint: address
      ? `The operator must set the site URL to ${address}`
      : 'The operator must check the site URL and any login page in front of the site.',
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
