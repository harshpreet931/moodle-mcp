import { MASK, type Secret } from './secret.ts';

/** Result fields that hold credentials. A test compares this list with the catalogue. */
export const CREDENTIAL_KEYS: ReadonlySet<string> = new Set([
  'accesstoken',
  'apikey',
  'enrolmentkey',
  'enrolpassword',
  'guestpassword',
  'password',
  'privatetoken',
  'reg_password',
  'resourcekey',
  'secret',
  'servicesalt',
  'sitesecret',
  'token',
  'userprivateaccesskey',
]);

/** Returns a function that copies a JSON value without the credentials in it. */
export function createRedactor(token: Secret): (value: unknown) => unknown {
  function redact(value: unknown): unknown {
    if (typeof value === 'string') return redactText(value, token);
    if (Array.isArray(value)) return value.map(redact);
    if (typeof value !== 'object' || value === null) return value;
    return Object.fromEntries(
      Object.entries(value).map(([key, child]) => [
        key,
        CREDENTIAL_KEYS.has(key) ? mask(child) : redact(child),
      ]),
    );
  }

  function mask(value: unknown): unknown {
    if (typeof value === 'string') return value === '' ? '' : MASK;
    if (Array.isArray(value)) return value.map(mask);
    return redact(value);
  }

  return redact;
}

function redactText(text: string, token: Secret): string {
  return withoutFileKeys(text.replaceAll(token.reveal(), MASK));
}

/** `tokenpluginfile.php` links carry a key that opens every file the user can see. */
function withoutFileKeys(text: string): string {
  return text
    .replace(/tokenpluginfile\.php\/[^/\s"'<>]+\//g, 'pluginfile.php/')
    .replace(
      /tokenpluginfile\.php(\?[^\s"'<>]*)/g,
      (_, query: string) => `pluginfile.php${query.replace(/\btoken=[^&]*/g, `token=${MASK}`)}`,
    );
}
