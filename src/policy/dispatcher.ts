import type { Catalog, FunctionSpec } from '../catalog/types.ts';
import { MoodleError } from '../moodle/types.ts';
import type { MoodleTransport, MoodleWarning } from '../moodle/types.ts';
import { checkArguments } from './arguments.ts';
import { audited, collectIds, describeError } from './audit.ts';
import type { Audit } from './audit.ts';
import { exceeds, riskOf } from './policy.ts';
import type { Availability, Caller, CheckedCall, Dispatcher, Policy } from './types.ts';

export interface DispatcherDeps {
  transport: MoodleTransport;
  catalog: Catalog;
  policy: Policy;
  /** Functions in the token's service. */
  functions: ReadonlySet<string>;
  audit: Audit;
}

type Args = Record<string, unknown>;

export function createDispatcher(deps: DispatcherDeps): Dispatcher {
  const { transport, catalog, policy, functions, audit } = deps;

  function availability(fn: string): Availability {
    const spec = catalog.get(fn);
    if (!spec) return { available: false, why: 'unknown', reason: unknownReason(fn) };
    const decision = policy.permits(spec);
    if (spec.flags.includes('unusable') && !decision.allowed) {
      return { available: false, why: 'unusable', reason: decision.reason };
    }
    if (!functions.has(fn)) {
      const reason = `${fn} is not in the web service of this token. A Moodle administrator can add it under Site administration > Server > Web services > External services, if this version of Moodle has it.`;
      return { available: false, why: 'not_in_service', reason };
    }
    if (!decision.allowed) return { available: false, why: 'policy', reason: decision.reason };
    return { available: true, risk: decision.risk };
  }

  function unknownReason(fn: string): string {
    if (!functions.has(fn)) return `There is no Moodle function called ${JSON.stringify(fn)}.`;
    return `${fn} comes from a plugin this server has no description of, so its arguments and risk are unknown. The operator can export the descriptions with docker/export-functions.php and set "catalog", or install the companion plugin local_mcpbridge.`;
  }

  function describe(fn: string): FunctionSpec {
    const status = availability(fn);
    const spec = catalog.get(fn);
    if (status.available && spec) return spec;
    const reason = status.available ? unknownReason(fn) : status.reason;
    const forbidden = !status.available && status.why === 'policy';
    throw new MoodleError(forbidden ? 'policy_denied' : 'unavailable_function', reason);
  }

  function inspect(fn: string, args: Args, caller: Caller): CheckedCall {
    const spec = describe(fn);
    checkArguments(spec, args);
    const decision = policy.decide(spec, args);
    if (!decision.allowed) throw new MoodleError('policy_denied', decision.reason);
    if (exceeds(decision.risk, caller.ceiling)) {
      throw new MoodleError(
        'policy_denied',
        `${fn} is ${decision.risk} with these arguments, and ${caller.tool} may only make ${caller.ceiling} calls.`,
      );
    }
    return { spec, risk: decision.risk, needsConfirmation: decision.needsConfirmation };
  }

  function refuse(fn: string, args: Args, caller: Caller, error: unknown): void {
    const spec = catalog.get(fn);
    audit({
      tool: caller.tool,
      function: fn,
      risk: spec ? riskOf(spec, args) : 'destructive',
      outcome: 'refused',
      ...describeError(error),
      durationMs: 0,
      ids: collectIds(args),
    });
  }

  function check(fn: string, args: Args, caller: Caller): CheckedCall {
    try {
      return inspect(fn, args, caller);
    } catch (error) {
      refuse(fn, args, caller, error);
      throw error;
    }
  }

  return {
    availability,
    check,

    async call(fn, args, caller, options = {}) {
      const { spec, risk, needsConfirmation } = check(fn, args, caller);
      if (needsConfirmation && !options.confirmed) {
        const error = new MoodleError('policy_denied', `${fn} needs the approval of a person.`);
        refuse(fn, args, caller, error);
        throw error;
      }
      const entry = { tool: caller.tool, function: fn, risk, ids: collectIds(args) };
      return audited(audit, entry, async () => {
        const result = await transport.call(fn, args, {
          signal: caller.signal,
          readOnly: risk === 'read',
          output: spec.output,
          ...(options.text && { text: options.text }),
        });
        if (risk !== 'read') rejectWarnings(fn, args, result);
        return result;
      });
    },
  };
}

/** Moodle answers many refused writes with HTTP 200 and a list of warnings. */
function rejectWarnings(fn: string, args: Args, result: unknown): void {
  const warnings = warningsOf(result);
  const first = warnings[0];
  if (!first) return;
  const messages = warnings.map((warning) => `${warning.message} (${warning.warningcode})`);
  if (changesOneThing(args)) {
    const isDenied = first.warningcode.startsWith('nopermission');
    throw new MoodleError(isDenied ? 'permission' : 'moodle', `Refused: ${messages.join('; ')}`, {
      code: first.warningcode,
      hint: isDenied
        ? 'The Moodle user of this server lacks this permission. Retrying will not help.'
        : 'Moodle did not make this change.',
    });
  }
  throw new MoodleError('moodle', `${fn} reported problems: ${messages.join('; ')}`, {
    code: first.warningcode,
    hint: 'Some of the change may have been made. Read the current state before trying again.',
    outcomeUnknown: true,
  });
}

/** A list with one item: Moodle warns about items that it skipped, so here nothing was changed. */
function changesOneThing(args: Args): boolean {
  const lists = Object.values(args).filter((value) => Array.isArray(value));
  return lists.length === 1 && lists[0]?.length === 1;
}

function warningsOf(result: unknown): MoodleWarning[] {
  // Some functions, mod_assign_save_submission among them, return the bare list.
  const list = Array.isArray(result) ? result : (result as { warnings?: unknown } | null)?.warnings;
  if (!Array.isArray(list)) return [];
  return list.filter(
    (item): item is MoodleWarning =>
      typeof item === 'object' && item !== null && 'warningcode' in item,
  );
}
