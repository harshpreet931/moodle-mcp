import type { TextMode } from '../moodle/types.ts';
import type { FunctionSpec, Risk } from '../catalog/types.ts';

export type Decision =
  { allowed: true; risk: Risk; needsConfirmation: boolean } | { allowed: false; reason: string };

export interface Policy {
  /** Could this function ever be called? Used to hide tools and label search results. */
  permits(spec: FunctionSpec): Decision;
  /** The binding check, made with the real arguments. */
  decide(spec: FunctionSpec, args: Record<string, unknown>): Decision;
}

export type Availability =
  | { available: true; risk: Risk }
  | { available: false; why: 'unknown' | 'not_in_service' | 'policy' | 'unusable'; reason: string };

/** Who is calling, for limits and the audit log. */
export interface Caller {
  tool: string;
  /** Calls above this risk are refused, whatever the operator allows. */
  ceiling: Risk;
  signal: AbortSignal;
}

export interface CheckedCall {
  spec: FunctionSpec;
  risk: Risk;
  needsConfirmation: boolean;
}

/** The only route from tools to Moodle: validate, decide, call, audit. Never prompts. */
export interface Dispatcher {
  availability(fn: string): Availability;
  /** Everything `call` would refuse is refused here, without contacting Moodle. */
  check(fn: string, args: Record<string, unknown>, caller: Caller): CheckedCall;
  /**
   * `confirmed` states that a human approved exactly this call (or that none is needed). A call
   * that needs confirmation without it is refused.
   * A write that returns warnings throws, with `outcomeUnknown`.
   */
  call(
    fn: string,
    args: Record<string, unknown>,
    caller: Caller,
    options?: { text?: TextMode; confirmed?: boolean },
  ): Promise<unknown>;
}
