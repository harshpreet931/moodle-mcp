import type { Catalog, FunctionSpec } from '../../src/catalog/types.ts';
import type { CallOptions, MoodleTransport, SiteInfo, TextMode } from '../../src/moodle/types.ts';
import type { Plan, ToolContext } from '../../src/tools/types.ts';

/** For the reports of tools that do not look at their plan. */
export const NO_PLAN: Plan = { summary: '', calls: [] };

/** Canned answers by function name; a function computes the answer from the arguments. */
export type Responses = Record<string, unknown>;

export interface RecordedRead {
  fn: string;
  args: Record<string, unknown>;
  options: { text?: TextMode } | undefined;
}

export interface RecordedCall {
  fn: string;
  args: Record<string, unknown>;
}

function respond(responses: Responses, fn: string, args: Record<string, unknown>): unknown {
  if (!Object.hasOwn(responses, fn)) throw new Error(`No canned response for ${fn}`);
  const response = responses[fn];
  return typeof response === 'function' ? response(args) : response;
}

export function fakeSite(overrides: Partial<SiteInfo> = {}): SiteInfo {
  return {
    siteName: 'Test Moodle',
    release: '5.3.2',
    userId: 4,
    username: 'teacher1',
    fullName: 'Teacher One',
    isSiteAdmin: false,
    functions: new Set(),
    canUpload: true,
    canDownload: true,
    ...overrides,
  };
}

/** A function without parameters or result unless told otherwise. */
export function fakeSpec(
  spec: Pick<FunctionSpec, 'name' | 'risk'> & Partial<FunctionSpec>,
): FunctionSpec {
  return {
    component: 'moodle',
    domain: 'site',
    description: `Description of ${spec.name}`,
    flags: [],
    input: { type: 'object', properties: {}, additionalProperties: false },
    output: null,
    deprecated: false,
    ...spec,
  };
}

/** Searches by plain substring; ranking is tested with the real catalogue. */
export function fakeCatalog(specs: FunctionSpec[] = []): Catalog {
  return {
    release: '5.3.2',
    get: (name) => specs.find((spec) => spec.name === name),
    all: () => specs,
    search: ({ query, domain, risk, limit }) =>
      specs
        .filter((spec) => `${spec.name} ${spec.description}`.includes(query))
        .filter((spec) => domain === undefined || spec.domain === domain)
        .filter((spec) => risk === undefined || spec.risk === risk)
        .slice(0, limit),
  };
}

/** Answers from `responses` and records what was asked. Reading anything else throws. */
export function fakeContext(
  responses: Responses,
  overrides: Partial<ToolContext> = {},
): ToolContext & { reads: RecordedRead[] } {
  const reads: RecordedRead[] = [];
  return {
    reads,
    site: fakeSite({ functions: new Set(Object.keys(responses)) }),
    siteUrl: 'https://moodle.example',
    roles: {},
    read: async <T>(
      fn: string,
      args: Record<string, unknown> = {},
      options?: RecordedRead['options'],
    ) => {
      reads.push({ fn, args, options });
      return (await respond(responses, fn, args)) as T;
    },
    download: async (url) => {
      throw new Error(`No canned file for ${url}`);
    },
    catalog: fakeCatalog(),
    availability: (fn) =>
      Object.hasOwn(responses, fn)
        ? { available: true, risk: 'read' }
        : { available: false, why: 'not_in_service', reason: `${fn} is not in the service.` },
    surface: { access: 'read', toolsets: [], hidden: [], missingFunctions: {} },
    maxResultChars: 24_000,
    signal: new AbortController().signal,
    progress: async () => {},
    ...overrides,
  };
}

/** The layer below policy: answers from `responses` and records calls and uploads. */
export function fakeTransport(responses: Responses): MoodleTransport & {
  calls: RecordedCall[];
  /** What the transport was told about each of `calls`. */
  options: (CallOptions | undefined)[];
  uploads: { name: string; data: Uint8Array; itemId?: number }[];
} {
  const calls: RecordedCall[] = [];
  const options: (CallOptions | undefined)[] = [];
  const uploads: { name: string; data: Uint8Array; itemId?: number }[] = [];
  return {
    calls,
    options,
    uploads,
    call: async (fn, args, given) => {
      calls.push({ fn, args });
      options.push(given);
      return respond(responses, fn, args);
    },
    upload: async (file) => {
      uploads.push(file);
      return { itemId: file.itemId || 1001, filename: file.name, size: file.data.length };
    },
    download: async (url) => {
      throw new Error(`No canned file for ${url}`);
    },
  };
}
