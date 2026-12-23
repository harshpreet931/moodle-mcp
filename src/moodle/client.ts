import * as z from 'zod/v4';
import { encodeArguments } from './encode.ts';
import { fileFailure, functionFailure, unusableAnswer } from './errors.ts';
import { createPoster } from './http.ts';
import type { Answer } from './http.ts';
import { createRedactor } from './redact.ts';
import { restoreObjects, toBrowserLinks } from './result.ts';
import type { Secret } from './secret.ts';
import { MoodleError } from './types.ts';
import type {
  CallOptions,
  DownloadedFile,
  MoodleTransport,
  TextMode,
  UploadedFile,
} from './types.ts';
import { parseUrl } from './url.ts';

const MAX_ANSWER_BYTES = 20 * 1024 * 1024;

const TEXT_SETTINGS: Record<TextMode, Record<string, string>> = {
  display: { moodlewssettingraw: '0', moodlewssettingfilter: '1', moodlewssettingfileurl: '1' },
  unfiltered: { moodlewssettingraw: '0', moodlewssettingfilter: '0', moodlewssettingfileurl: '1' },
  edit: { moodlewssettingraw: '1', moodlewssettingfilter: '0', moodlewssettingfileurl: '0' },
};

const refusedUpload = z.object({ errortype: z.string(), error: z.string() });
const storedUpload = z.object({
  itemid: z.coerce.number(),
  filename: z.string(),
  filesize: z.coerce.number(),
});

export function createTransport(options: {
  url: string;
  token: Secret;
  timeoutMs: number;
  maxConcurrency: number;
  fetch?: typeof fetch;
}): MoodleTransport {
  const { url: siteUrl, token } = options;
  const post = createPoster(options);
  const redact = createRedactor(token);

  /** The JSON in an answer, without credentials; undefined when it is not JSON. */
  function readJson(answer: Answer): unknown {
    try {
      return redact(JSON.parse(textOf(answer)));
    } catch {
      return undefined;
    }
  }

  async function call(
    fn: string,
    args: Record<string, unknown>,
    { signal, text = 'display', readOnly = false, output }: CallOptions = {},
  ): Promise<unknown> {
    const body = new URLSearchParams([
      ['wstoken', token.reveal()],
      ['wsfunction', fn],
      ['moodlewsrestformat', 'json'],
      ...Object.entries(TEXT_SETTINGS[text]),
      ...encodeArguments(args),
    ]);
    const answer = await post({
      url: `${siteUrl}/webservice/rest/server.php`,
      body,
      readOnly,
      maxBytes: MAX_ANSWER_BYTES,
      signal,
    });
    const result = readJson(answer);
    const failure = functionFailure(result, readOnly);
    if (failure) throw failure;
    if (result === undefined || !isOk(answer)) throw unusable(answer, readOnly);
    const restored = restoreObjects(result, output);
    return text === 'edit' ? restored : toBrowserLinks(restored, siteUrl);
  }

  async function upload(
    file: { name: string; data: Uint8Array; itemId?: number },
    { signal }: { signal?: AbortSignal } = {},
  ): Promise<UploadedFile> {
    const body = new FormData();
    body.set('token', token.reveal());
    body.set('itemid', String(file.itemId ?? 0));
    body.set('file', new Blob([new Uint8Array(file.data)]), file.name);
    const answer = await post({
      url: `${siteUrl}/webservice/upload.php`,
      body,
      readOnly: false,
      maxBytes: MAX_ANSWER_BYTES,
      signal,
    });
    const result = readJson(answer);
    const failure = fileFailure(result, false);
    if (failure) throw failure;
    const stored = readUpload(result);
    if (!stored) throw unusable(answer, false);
    return stored;
  }

  async function download(
    url: string,
    { maxBytes, signal }: { maxBytes: number; signal?: AbortSignal },
  ): Promise<DownloadedFile> {
    const target = downloadUrl(url, siteUrl);
    const answer = await post({
      url: target,
      body: new URLSearchParams({ token: token.reveal() }),
      readOnly: true,
      maxBytes,
      signal,
    });
    const disposition = answer.headers.get('content-disposition');
    if (disposition === null) {
      const failure = fileFailure(readJson(answer), true);
      if (failure) throw failure;
    }
    const mimeType = answer.headers.get('content-type')?.split(';')[0] ?? '';
    // Moodle names every file it sends, so an unnamed web page is an error or login page.
    if (!isOk(answer) || (disposition === null && mimeType === 'text/html')) {
      throw unusable(answer, true);
    }
    return {
      filename: filenameIn(disposition) ?? lastSegment(target),
      mimeType: mimeType || 'application/octet-stream',
      data: answer.body,
    };
  }

  return { call, upload, download };
}

function readUpload(result: unknown): UploadedFile | undefined {
  const [record]: unknown[] = Array.isArray(result) ? result : [];
  const refused = refusedUpload.safeParse(record);
  if (refused.success) {
    const { errortype, error } = refused.data;
    throw new MoodleError('invalid_arguments', error, { code: errortype });
  }
  const stored = storedUpload.safeParse(record);
  if (!stored.success) return undefined;
  const { itemid, filename, filesize } = stored.data;
  return { itemId: itemid, filename, size: filesize };
}

/** The token goes with the request, so only file URLs of the configured site are accepted. */
function downloadUrl(url: string, siteUrl: string): string {
  const site = new URL(siteUrl);
  const base = site.pathname.replace(/\/$/, '');
  const target = parseUrl(url);
  const path = target?.pathname.startsWith(`${base}/`)
    ? /^\/(?:webservice\/)?pluginfile\.php\/(.+)$/.exec(target.pathname.slice(base.length))?.[1]
    : undefined;
  if (!target || target.origin !== site.origin || !path) {
    throw new MoodleError('invalid_arguments', 'This is not the URL of a file on this site.', {
      hint: `File URLs start with ${siteUrl}/pluginfile.php/`,
    });
  }
  return `${siteUrl}/webservice/pluginfile.php/${path}${target.search}`;
}

function filenameIn(disposition: string | null): string | undefined {
  const name = disposition?.match(/filename="([^"]+)"/)?.[1];
  // Moodle sends the name as raw UTF-8, which fetch exposes one character per byte.
  return name === undefined ? undefined : Buffer.from(name, 'latin1').toString('utf8');
}

function lastSegment(url: string): string {
  const { pathname } = new URL(url);
  return pathname.slice(pathname.lastIndexOf('/') + 1);
}

function isOk({ status }: Answer): boolean {
  return status >= 200 && status < 300;
}

function unusable(answer: Answer, readOnly: boolean): MoodleError {
  return unusableAnswer(answer.status, textOf(answer).trim(), readOnly);
}

function textOf({ body }: Answer): string {
  return new TextDecoder().decode(body);
}
