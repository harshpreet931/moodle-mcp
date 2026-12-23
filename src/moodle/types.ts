import type { JsonSchema } from '../json-schema.ts';

/**
 * - `display`: filtered text; file links rewritten from `/webservice/pluginfile.php` to
 *   `/pluginfile.php` so that they open in the user's own browser session.
 * - `unfiltered`: the same without Moodle's filters, which turn addresses into links and "(y)" into
 *   an image. For text that people read, change and write back.
 * - `edit`: stored text untouched (raw, no link rewriting). Required before a tool writes it back.
 */
export type TextMode = 'display' | 'unfiltered' | 'edit';

export interface CallOptions {
  signal?: AbortSignal;
  /** `display` unless given. */
  text?: TextMode;
  /**
   * True only when these exact arguments were judged a read. Allows one retry after a network
   * failure. Otherwise the call is never retried, and `outcomeUnknown` is set on a timeout, dropped
   * connection, empty or non-JSON body, or `invalidresponse`.
   */
  readOnly?: boolean;
  /** Declared result, used only to turn `[]` into `{}` where an object is declared. */
  output?: JsonSchema | null;
}

export interface UploadedFile {
  itemId: number;
  filename: string;
  size: number;
}

export interface DownloadedFile {
  filename: string;
  mimeType: string;
  data: Uint8Array;
}

/**
 * Lowest layer: turns one operation into one HTTP request. Knows nothing about policy.
 * The token goes in POST bodies, only to the configured origin; redirects are never followed.
 * Results have credentials removed (see redact.ts) before they are returned.
 */
export interface MoodleTransport {
  /**
   * Throws `invalid_arguments` before sending when
   * - any key at any depth fails /^[A-Za-z0-9_-]+$/, or a top-level key is a protocol field
   *   (`wstoken`, `wsfunction`, `moodlewsrestformat`, `moodlewssetting*`, in any case);
   * - any value is null, an empty array or an empty object: form encoding cannot express them, and
   *   dropping them silently would change the meaning. `undefined` is omitted;
   * - any value is the mask that replaces credentials in results.
   */
  call(fn: string, args: Record<string, unknown>, options?: CallOptions): Promise<unknown>;
  /** Adds one file to the user's draft area. `itemId` 0 or absent starts a new area. */
  upload(
    file: { name: string; data: Uint8Array; itemId?: number },
    options?: { signal?: AbortSignal },
  ): Promise<UploadedFile>;
  /**
   * Accepts `/pluginfile.php/` or `/webservice/pluginfile.php/` URLs of the configured site only.
   * A JSON body with `error` and `errorcode` and no Content-Disposition is a failure whatever the status.
   */
  download(
    url: string,
    options: { maxBytes: number; signal?: AbortSignal },
  ): Promise<DownloadedFile>;
}

export type MoodleErrorKind =
  | 'auth' // token missing, invalid, expired or IP-blocked
  | 'unavailable_function' // not on the site or not in the token's service
  | 'permission' // the Moodle user lacks a capability
  | 'policy_denied' // this server's operator forbids it
  | 'invalid_arguments'
  | 'not_found'
  | 'user_action_required' // site policy, forced password change, incomplete profile
  | 'maintenance'
  | 'misconfigured_site' // redirect, HTML answer, REST disabled
  | 'network'
  | 'cancelled'
  | 'result_too_large'
  | 'moodle'; // anything else Moodle reports

/** The `code` of errors for which Moodle gives none: a fault inside the function that was called. */
export const CRASH = 'crash';

/** The only error type that crosses module boundaries. Its message is safe to show to a model. */
export class MoodleError extends Error {
  readonly kind: MoodleErrorKind;
  /** Moodle's `errorcode`, or `CRASH`. Absent when the answer did not come from a function. */
  readonly code: string | undefined;
  /** What to do next, phrased for an agent. */
  readonly hint: string | undefined;
  /** True when a write may have happened even though the call failed. */
  readonly outcomeUnknown: boolean;

  constructor(
    kind: MoodleErrorKind,
    message: string,
    details: { code?: string; hint?: string; outcomeUnknown?: boolean; cause?: unknown } = {},
  ) {
    super(message, { cause: details.cause });
    this.name = 'MoodleError';
    this.kind = kind;
    this.code = details.code;
    this.hint = details.hint;
    this.outcomeUnknown = details.outcomeUnknown ?? false;
  }
}

/** Moodle reports many refused writes this way, with HTTP 200 and no exception. */
export interface MoodleWarning {
  item?: string;
  itemid?: number;
  warningcode: string;
  message: string;
}

export interface SiteInfo {
  siteName: string;
  release: string;
  userId: number;
  username: string;
  fullName: string;
  isSiteAdmin: boolean;
  /** Functions in the token's service. Presence does not mean the user has permission. */
  functions: ReadonlySet<string>;
  canUpload: boolean;
  canDownload: boolean;
}
