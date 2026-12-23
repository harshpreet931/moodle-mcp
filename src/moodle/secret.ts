import { inspect } from 'node:util';

/** Stands for a credential wherever one would have been shown. */
export const MASK = '[redacted]';

/** Wraps a credential so that logging, templating or serialising it by accident prints a mask. */
export class Secret {
  readonly #value: string;

  constructor(value: string) {
    this.#value = value;
  }

  /** The real value. Call only where the credential is sent. */
  reveal(): string {
    return this.#value;
  }

  toString(): string {
    return MASK;
  }

  toJSON(): string {
    return MASK;
  }

  [inspect.custom](): string {
    return MASK;
  }
}
