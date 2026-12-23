import { MoodleError } from './types.ts';

export type Limiter = <T>(task: () => Promise<T>, signal?: AbortSignal) => Promise<T>;

/** Runs at most `max` tasks at once; the others wait in order and can be aborted while waiting. */
export function createLimiter(max: number): Limiter {
  const waiting = new Set<() => void>();
  let running = 0;

  async function acquire(signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) throw cancelled();
    if (running < max) {
      running += 1;
      return;
    }
    await new Promise<void>((resolve, reject) => {
      const start = () => {
        signal?.removeEventListener('abort', abandon);
        resolve();
      };
      const abandon = () => {
        waiting.delete(start);
        reject(cancelled());
      };
      waiting.add(start);
      signal?.addEventListener('abort', abandon, { once: true });
    });
  }

  /** Hands the place to the next task, so `running` changes only when nobody waits. */
  function release(): void {
    const [next] = waiting;
    if (!next) {
      running -= 1;
      return;
    }
    waiting.delete(next);
    next();
  }

  return async (task, signal) => {
    await acquire(signal);
    try {
      return await task();
    } finally {
      release();
    }
  };
}

function cancelled(): MoodleError {
  return new MoodleError('cancelled', 'The request was cancelled before it was sent.');
}
