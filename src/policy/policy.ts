import type { PolicyConfig } from '../config/types.ts';
import { nearestName } from '../catalog/nearest.ts';
import type { FunctionSpec, Risk } from '../catalog/types.ts';
import type { Decision, Policy } from './types.ts';

const RISKS: readonly Risk[] = ['read', 'write', 'destructive'];

export function exceeds(risk: Risk, ceiling: Risk): boolean {
  return RISKS.indexOf(risk) > RISKS.indexOf(ceiling);
}

/** The risk of a function with these arguments. A choice nobody has reviewed is destructive. */
export function riskOf(spec: FunctionSpec, args: Record<string, unknown>): Risk {
  const rule = spec.riskByArgument;
  if (!rule) return spec.risk;
  const chosen = rule.arguments.map((path) => valueAt(args, path.split('.')));
  const isChoice = (value: unknown): boolean =>
    ['string', 'boolean', 'undefined'].includes(typeof value);
  if (!chosen.every(isChoice)) return 'destructive';
  const key = chosen.join('/');
  return (Object.hasOwn(rule.values, key) && rule.values[key]) || 'destructive';
}

/** Undefined when it was left out; null, which no rule lists, when the path leads through a value. */
function valueAt(args: Record<string, unknown>, path: string[]): unknown {
  let value: unknown = args;
  for (const name of path) {
    if (value === undefined) return undefined;
    if (typeof value !== 'object' || value === null) return null;
    value = new Map(Object.entries(value)).get(name);
  }
  return value;
}

export function createPolicy(config: PolicyConfig): Policy {
  const allowed = config.allow.map(toRegExp);
  const denied = config.deny.map(toRegExp);

  function refusal(spec: FunctionSpec, risk: Risk): string | undefined {
    const { name, flags } = spec;
    if (flags.includes('unusable')) {
      return `${name} needs a browser session, so it can never work with a web service token.`;
    }
    if (flags.includes('blocked') && !config.unblock.includes(name)) {
      return `${name} is blocked because it returns credentials or runs other functions. The operator can permit it with the "unblock" setting.`;
    }
    if (denied.some((pattern) => pattern.test(name))) {
      return `The operator of this server forbids ${name} with the "deny" setting.`;
    }
    if (allowed.length > 0 && !allowed.some((pattern) => pattern.test(name))) {
      return `${name} is not among the functions the operator permits with the "allow" setting.`;
    }
    if (exceeds(risk, config.access)) {
      return `${name} is ${risk} here, and this server only permits ${config.access} access. The operator can raise it with the "access" setting.`;
    }
    return undefined;
  }

  function needsConfirmation(spec: FunctionSpec, risk: Risk): boolean {
    if (config.confirm === 'never') return false;
    if (config.confirm === 'writes' && risk !== 'read') return true;
    return (
      risk === 'destructive' || spec.flags.includes('sends') || spec.flags.includes('privilege')
    );
  }

  function judge(spec: FunctionSpec, risk: Risk): Decision {
    const reason = refusal(spec, risk);
    if (reason) return { allowed: false, reason };
    return { allowed: true, risk, needsConfirmation: needsConfirmation(spec, risk) };
  }

  return {
    permits: (spec) => judge(spec, spec.risk),
    decide: (spec, args) => judge(spec, riskOf(spec, args)),
  };
}

/** A misspelt rule would silently forbid or permit nothing, so it is an error. */
export function requireKnownNames(
  { allow, deny, unblock }: Pick<PolicyConfig, 'allow' | 'deny' | 'unblock'>,
  names: readonly string[],
): void {
  for (const [setting, patterns] of Object.entries({ allow, deny })) {
    for (const pattern of patterns) {
      const matcher = toRegExp(pattern);
      if (!names.some((name) => matcher.test(name))) throw unknownName(setting, pattern, names);
    }
  }
  for (const name of unblock) {
    if (!names.includes(name)) throw unknownName('unblock', name, names);
  }
}

function unknownName(setting: string, pattern: string, names: readonly string[]): Error {
  const nearest = pattern.includes('*') ? undefined : nearestName(pattern, names);
  return new Error(
    `The "${setting}" setting has "${pattern}", which matches no Moodle function.${nearest ? ` Did you mean "${nearest}"?` : ''}`,
  );
}

function toRegExp(pattern: string): RegExp {
  const literal = (part: string): string => part.replaceAll(/[.+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${pattern.split('*').map(literal).join('.*')}$`);
}
