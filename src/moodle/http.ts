import { redirected } from './errors.ts';
import { createLimiter } from './limiter.ts';
import { MoodleError } from './types.ts';

export interface HttpOptions {
  timeoutMs: number;
  maxConcurrency: number;
  fetch?: typeof fetch;
}

export interface Post {
  url: string;
  body: URLSearchParams | FormData;
  readOnly: boolean;
  maxBytes: number;
  signal: AbortSignal | undefined;
}

export interface Answer {
  status: number;
  headers: Headers;
  body: Uint8Array;
}

/** Failures that happen before anything is sent. */
const NEVER_SENT = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT']);

/** Sends POST requests; every failure to get a complete answer becomes a MoodleError. */
export function createPoster(options: HttpOptions): (post: Post) => Promise<Answer> {
  const send = options.fetch ?? fetch;
  const limit = createLimiter(options.maxConcurrency);

  async function attempt(post: Post): Promise<Answer> {
    const timeout = AbortSignal.timeout(options.timeoutMs);
    const response = await send(post.url, {
      method: 'POST',
      body: post.body,
      redirect: 'manual',
      signal: post.signal ? AbortSignal.any([post.signal, timeout]) : timeout,
    });
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel();
      throw redirected(post.url, response.headers.get('location'));
    }
    return {
      status: response.status,
      headers: response.headers,
      body: await readBody(response, post),
    };
  }

  async function attemptWithRetry(post: Post): Promise<Answer> {
    try {
      return await attempt(post);
    } catch (error) {
      if (!post.readOnly || post.signal?.aborted || !isConnectionFailure(error)) throw error;
      return attempt(post);
    }
  }

  return (post) =>
    limit(async () => {
      try {
        return await attemptWithRetry(post);
      } catch (error) {
        throw error instanceof MoodleError ? error : failure(error, post, options.timeoutMs);
      }
    }, post.signal);
}

async function readBody(response: Response, post: Post): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.length;
    // Throwing here also cancels the rest of the transfer.
    if (size > post.maxBytes) throw tooLarge(post);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

function tooLarge(post: Post): MoodleError {
  return new MoodleError('result_too_large', `The answer is over ${post.maxBytes} bytes.`, {
    hint: 'Ask for less at once.',
    outcomeUnknown: !post.readOnly,
  });
}

/** fetch reports refused and dropped connections as TypeError; timeouts have their own type. */
function isConnectionFailure(error: unknown): boolean {
  return error instanceof TypeError;
}

function failure(cause: unknown, post: Post, timeoutMs: number): MoodleError {
  if (post.signal?.aborted) {
    return new MoodleError('cancelled', 'The request was cancelled.', {
      outcomeUnknown: !post.readOnly,
      cause,
    });
  }
  const { host } = new URL(post.url);
  if (!isConnectionFailure(cause)) {
    return new MoodleError('network', `${host} did not answer within ${timeoutMs} ms.`, {
      hint: 'Ask for less at once, or try again later.',
      outcomeUnknown: !post.readOnly,
      cause,
    });
  }
  const code = networkCode(cause);
  return new MoodleError('network', `The connection to ${host} failed${code && ` (${code})`}.`, {
    hint: 'The site may be down, or the operator must check the site URL.',
    outcomeUnknown: !post.readOnly && !NEVER_SENT.has(code),
    cause,
  });
}

/** Node puts the system error, such as ECONNREFUSED, in the `cause` of the TypeError. */
function networkCode(error: unknown): string {
  const cause = error instanceof Error ? error.cause : undefined;
  return cause instanceof Error && 'code' in cause ? String(cause.code) : '';
}
