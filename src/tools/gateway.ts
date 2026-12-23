import * as z from 'zod/v4';
import type { FunctionSpec, Risk } from '../catalog/types.ts';
import { MoodleError } from '../moodle/types.ts';
import { checkArguments, describeSchema } from '../policy/arguments.ts';
import { exceeds, riskOf } from '../policy/policy.ts';
import { describeCall } from './call-summary.ts';
import { fitResult, truncation } from './raw-result.ts';
import { page } from './shared/page.ts';
import type { CuratedTool, ToolContext, Toolset } from './types.ts';
import { readTool, writeTool } from './types.ts';

const CALLERS: Record<Risk, string> = {
  read: 'moodle_call_read_function',
  write: 'moodle_call_write_function',
  destructive: 'moodle_call_destructive_function',
};

const risk = z.enum(['read', 'write', 'destructive']);

const RAW =
  "Arguments and results are Moodle's own: its names, instance ids (not cmids) and Unix times.";

const hit = z.strictObject({
  name: z.string(),
  description: z.string().optional(),
  domain: z.string().optional(),
  risk: risk.optional().describe('What it can do to the site'),
  risk_by_argument: z
    .strictObject({ arguments: z.array(z.string()), values: z.record(z.string(), risk) })
    .optional()
    .describe(
      'Risk by value of these arguments, joined with "/", "" when left out; others are destructive',
    ),
  flags: z.array(z.string()).optional(),
  required_arguments: z.array(z.string()).optional(),
  available: z.boolean(),
  unavailable_reason: z.string().optional(),
  call_with: z.string().optional().describe('The tool that calls this function'),
  input_schema: z.looseObject({}).optional(),
  returns: z.string().optional().describe('Shape of the result, in TypeScript-like notation'),
});

type Hit = z.output<typeof hit>;

const findFunctions = readTool({
  name: 'moodle_find_functions',
  title: 'Find Moodle functions',
  description:
    'Searches every web service function of Moodle, for work that no other moodle_* tool covers. Describe the task in a few words, or give exact names. Each match says what it does, its risk, its required arguments, whether it can be used here, and which tool calls it. Use detail "schema" for the full arguments before calling one.',
  input: z.strictObject({
    query: z.string().min(1).max(200).optional().describe('e.g. "override quiz close date"'),
    names: z.array(z.string().max(100)).min(1).max(20).optional().describe('Exact function names'),
    domain: z.string().optional().describe('Only this area, as named in earlier results'),
    risk: risk.optional().describe('Only functions of this risk'),
    detail: z.enum(['summary', 'schema']).default('summary'),
    limit: z.int().min(1).max(50).default(8),
  }),
  output: z.strictObject({
    functions: z.array(hit),
    omitted: z.int().optional().describe('Matches left out to stay within the size limit'),
    note: z.string().optional(),
  }),
  requires: [],
  async run(input, ctx) {
    if (!input.query && !input.names && !input.domain) {
      throw new MoodleError('invalid_arguments', 'Give a query, names or a domain.');
    }
    const domains = [...new Set(ctx.catalog.all().map(({ domain }) => domain))].sort();
    if (input.domain !== undefined && !domains.includes(input.domain)) {
      throw new MoodleError('invalid_arguments', `There is no domain "${input.domain}".`, {
        hint: `The domains are: ${domains.join(', ')}.`,
      });
    }
    const describe = (spec: FunctionSpec): Hit => describeHit(spec, ctx, input.detail);
    const named = (input.names ?? []).map((name) => {
      const spec = ctx.catalog.get(name);
      return spec ? describe(spec) : describeUnknown(name, ctx);
    });
    const hits = [...named, ...search(input, ctx, describe)];
    const unique = [...new Map(hits.map((found) => [found.name, found])).values()];

    const { items } = page(unique, { offset: 0, hasMore: false }, ctx.maxResultChars);
    const omitted = unique.length - items.length;
    return {
      functions: items,
      ...(omitted > 0 && { omitted }),
      ...(unique.length === 0 && {
        note: `Nothing matches. The search knows English words only: use others or fewer, or list a domain: ${domains.join(', ')}.`,
      }),
    };
  },
});

interface SearchInput {
  query?: string | undefined;
  domain?: string | undefined;
  risk?: Risk | undefined;
  limit: number;
}

function search(
  input: SearchInput,
  ctx: ToolContext,
  describe: (spec: FunctionSpec) => Hit,
): Hit[] {
  const { query, domain, limit } = input;
  if (query === undefined && domain === undefined) return [];
  const specs = ctx.catalog.search({
    query: query ?? '',
    limit,
    includeInternal: domain === 'internal',
    ...(domain && { domain }),
    ...(input.risk && { risk: input.risk }),
  });
  const undescribed = query && !domain && !input.risk ? searchUndescribed(query, ctx) : [];
  return [...specs.map(describe), ...undescribed.slice(0, limit)];
}

/** Plugin functions this site has and the catalogue lacks: worth knowing about, though not callable. */
function searchUndescribed(query: string, ctx: ToolContext): Hit[] {
  const words = query.toLowerCase().split(/\W+/).filter(Boolean);
  if (words.length === 0) return [];
  return [...ctx.site.functions]
    .filter((name) => !ctx.catalog.get(name) && words.every((word) => name.includes(word)))
    .sort()
    .map((name) => describeUnknown(name, ctx));
}

function describeUnknown(name: string, ctx: ToolContext): Hit {
  const status = ctx.availability(name);
  return {
    name,
    available: false,
    ...(!status.available && { unavailable_reason: status.reason }),
  };
}

function describeHit(spec: FunctionSpec, ctx: ToolContext, detail: 'summary' | 'schema'): Hit {
  const status = ctx.availability(spec.name);
  return {
    name: spec.name,
    description: spec.description,
    domain: spec.domain,
    risk: spec.risk,
    ...(spec.riskByArgument && { risk_by_argument: spec.riskByArgument }),
    ...(spec.flags.length > 0 && { flags: spec.flags }),
    required_arguments: spec.input.required ?? [],
    available: status.available,
    ...(status.available
      ? { call_with: CALLERS[spec.risk] }
      : { unavailable_reason: status.reason }),
    ...(detail === 'schema' && {
      input_schema: { ...spec.input },
      returns: spec.output ? describeSchema(spec.output) : 'null',
    }),
  };
}

// No `fields` for changes: a misspelt one would only be noticed after the change was made.
const target = {
  function: z.string().describe('Exact name, from moodle_find_functions'),
  arguments: z
    .record(z.string(), z.unknown())
    .default({})
    .describe('Arguments of the function, by name'),
};

const called = z.strictObject({
  function: z.string(),
  result: z.unknown().describe('What Moodle returned'),
  truncated: truncation.optional(),
});

const callRead = readTool({
  name: CALLERS.read,
  title: 'Call a Moodle read function',
  description: `Calls any Moodle function that only reads, found with moodle_find_functions. Prefer a more specific moodle_* tool when there is one. ${RAW} Long lists are cut to whole items; continue with offset.`,
  input: z.strictObject({
    ...target,
    fields: z
      .array(z.string())
      .min(1)
      .optional()
      .describe(
        'Keep only these properties of the listed items, or of the result if it has no list',
      ),
    offset: z.int().min(0).optional().describe('First item of the main list to return'),
    limit: z.int().min(1).optional().describe('Most items of the main list to return'),
    text: z
      .enum(['display', 'edit'])
      .optional()
      .describe('"edit" returns stored text unfiltered, needed before writing it back'),
  }),
  output: called,
  requires: [],
  async run(input, ctx) {
    const fn = input.function;
    requireCaller(fn, input.arguments, 'read', ctx);
    const raw = await ctx.read(fn, input.arguments, input.text && { text: input.text });
    return { function: fn, ...fitResult(raw, input, ctx.maxResultChars, true) };
  },
});

function changeCaller(
  level: 'write' | 'destructive',
  texts: { title: string; description: string },
): CuratedTool {
  return writeTool({
    name: CALLERS[level],
    ...texts,
    risk: level,
    input: z.strictObject(target),
    output: called,
    requires: [],
    async plan(input, ctx) {
      const spec = requireCaller(input.function, input.arguments, level, ctx);
      return {
        summary: await describeCall(spec, input.arguments, ctx),
        calls: [{ fn: spec.name, args: input.arguments }],
      };
    },
    async report([raw], input, ctx) {
      return { function: input.function, ...fitResult(raw, {}, ctx.maxResultChars, false) };
    },
  });
}

const callWrite = changeCaller('write', {
  title: 'Call a Moodle write function',
  description: `Calls any Moodle function that creates or changes something, found with moodle_find_functions. Prefer a more specific moodle_* tool when there is one. ${RAW} What you leave out may be reset to a default, so read the current state first. A person may be asked to approve.`,
});

const callDestructive = changeCaller('destructive', {
  title: 'Call a Moodle destructive function',
  description: `Calls any Moodle function that deletes data, removes access or cannot be undone, found with moodle_find_functions. ${RAW} Only for what the user explicitly asked for. A person may be asked to approve.`,
});

/** Refuses functions of another risk, so that permission for one caller never covers more. */
function requireCaller(
  fn: string,
  args: Record<string, unknown>,
  caller: Risk,
  ctx: ToolContext,
): FunctionSpec {
  const status = ctx.availability(fn);
  const spec = ctx.catalog.get(fn);
  if (!status.available || !spec) throw unavailable(fn, ctx);

  checkArguments(spec, args);
  const actual = riskOf(spec, args);
  if (actual === caller) return spec;

  const values = spec.riskByArgument && Object.entries(spec.riskByArgument.values);
  const choices = values?.map(([value, level]) => `${value || 'left out'} (${level})`).join(', ');
  const because = choices ? ` with these arguments. Reviewed choices: ${choices}` : '';
  const callable = !exceeds(actual, ctx.surface.access);
  throw new MoodleError(
    callable ? 'invalid_arguments' : 'policy_denied',
    `${fn} is a ${actual} function${because}.`,
    {
      hint: callable
        ? `Call it with ${CALLERS[actual]}.`
        : `This server only permits ${ctx.surface.access} access. The operator can raise it with the "access" setting.`,
    },
  );
}

function unavailable(fn: string, ctx: ToolContext): MoodleError {
  const status = ctx.availability(fn);
  const reason = status.available ? `${fn} has no description.` : status.reason;
  const forbidden = !status.available && status.why === 'policy';
  const isName = ctx.site.functions.has(fn) || ctx.catalog.get(fn) !== undefined;
  return new MoodleError(forbidden ? 'policy_denied' : 'unavailable_function', reason, {
    ...(!isName && { hint: 'Find the right name with moodle_find_functions.' }),
  });
}

export const gateway: Toolset = {
  name: 'gateway',
  description: 'Finds and calls any Moodle function',
  default: true,
  tools: [findFunctions, callRead, callWrite, callDestructive],
};
