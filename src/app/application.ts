import * as z from 'zod/v4';
import { loadCatalog } from '../catalog/load.ts';
import type { Catalog, Risk } from '../catalog/types.ts';
import type { AppConfig } from '../config/types.ts';
import { loadSiteInfo } from '../moodle/site.ts';
import { createTransport } from '../moodle/client.ts';
import { MoodleError } from '../moodle/types.ts';
import type { DownloadedFile, MoodleTransport } from '../moodle/types.ts';
import { createAudit, audited } from '../policy/audit.ts';
import type { Audit } from '../policy/audit.ts';
import { createDispatcher } from '../policy/dispatcher.ts';
import { MAX_FILE_BYTES, openFiles } from '../policy/files.ts';
import { createPolicy, requireKnownNames, riskOf } from '../policy/policy.ts';
import type { Availability, Caller } from '../policy/types.ts';
import { describeCall } from '../tools/call-summary.ts';
import { fitResult } from '../tools/raw-result.ts';
import { buildRegistry } from '../tools/registry.ts';
import { toolsets } from '../tools/toolsets/index.ts';
import type { CuratedTool, FunctionTool, Plan, ToolContext, Toolset } from '../tools/types.ts';
import { confirmMessage, digestOf } from './confirmation.ts';
import { afterChange, invalidInput, toMoodleError } from './errors.ts';
import { buildInstructions } from './instructions.ts';
import { addSiteFunctions } from './site-functions.ts';
import { createStepRunner } from './steps.ts';
import type { CheckedStep } from './steps.ts';
import type { Application, InvokeOptions, Outcome } from './types.ts';

export interface ApplicationDeps {
  transport?: MoodleTransport;
  catalog?: Catalog;
  audit?: Audit;
  toolsets?: readonly Toolset[];
}

type Data = Record<string, unknown>;

/** A change being carried out for one tool call. */
interface Change {
  tool: string;
  ceiling: Risk;
  input: unknown;
  plan: Plan;
  report(results: unknown[]): Promise<Data>;
}

export async function createApplication(
  config: AppConfig,
  deps: ApplicationDeps = {},
): Promise<Application> {
  const { url, roles, catalog: dumpPath, token, timeoutMs, maxConcurrency } = config.site;
  const { maxResultChars } = config.surface;
  const audit = deps.audit ?? createAudit(config.auditLog);
  const files = config.filesRoot === undefined ? undefined : await openFiles(config.filesRoot);
  const transport = deps.transport ?? createTransport({ url, token, timeoutMs, maxConcurrency });

  const site = await loadSiteInfo(transport);
  const known = deps.catalog ?? (await loadCatalog(dumpPath === undefined ? {} : { dumpPath }));
  const catalog = await addSiteFunctions(known, site, transport);

  const { functions } = site;
  requireKnownNames(config.policy, [...catalog.all().map((spec) => spec.name), ...functions]);
  const policy = createPolicy(config.policy);
  const dispatcher = createDispatcher({ transport, catalog, policy, functions, audit });
  const availability = (fn: string): Availability => dispatcher.availability(fn);
  const confirmUploads = config.policy.confirm === 'writes';
  const steps = createStepRunner({ dispatcher, transport, files, audit, confirmUploads });
  const registry = buildRegistry({
    toolsets: deps.toolsets ?? toolsets,
    surface: config.surface,
    access: config.policy.access,
    hasFilesRoot: files !== undefined,
    catalog,
    availability,
  });

  function contextFor(tool: string, options: InvokeOptions): ToolContext {
    const { signal } = options;
    const reader: Caller = { tool, ceiling: 'read', signal };
    return {
      site,
      siteUrl: url,
      roles,
      read: async <T>(fn: string, args = {}, options = {}) =>
        (await dispatcher.call(fn, args, reader, options)) as T,
      download: (fileUrl) => download(fileUrl, reader),
      ...(files && { saveFile: (name: string, data: Uint8Array) => files.create(name, data) }),
      catalog,
      availability,
      surface: {
        access: config.policy.access,
        toolsets: registry.toolsets,
        hidden: registry.hidden,
        missingFunctions: registry.missingFunctions,
      },
      maxResultChars,
      signal,
      progress: (done, total, message) => options.progress(done, total, message),
    };
  }

  async function download(fileUrl: string, { tool, signal }: Caller): Promise<DownloadedFile> {
    if (!site.canDownload) {
      throw new MoodleError('permission', 'This token may not download files.', {
        hint: 'A Moodle administrator can tick "Can download files" in the settings of its web service.',
      });
    }
    const call = { tool, function: 'download', risk: 'read', ids: {} } as const;
    const options = { maxBytes: MAX_FILE_BYTES, signal };
    return audited(audit, call, () => transport.download(fileUrl, options));
  }

  async function runCurated(
    tool: CuratedTool,
    rawInput: unknown,
    options: InvokeOptions,
  ): Promise<Outcome> {
    const parsed = tool.input.strict().safeParse(rawInput ?? {});
    if (!parsed.success) return failure(invalidInput(tool.name, parsed.error));
    const input = parsed.data;
    const ctx = contextFor(tool.name, options);
    const shape = (output: unknown): Data => requireFit(tool.output.parse(output), maxResultChars);

    if (tool.risk === 'read') return { kind: 'ok', data: shape(await tool.run(input, ctx)) };
    const plan = await tool.plan(input, ctx);
    const change: Change = {
      tool: tool.name,
      ceiling: tool.risk,
      input,
      plan,
      report: async (results) => shape(await tool.report(results, input, ctx, plan)),
    };
    return carryOut(change, options);
  }

  async function runFunction(
    { name, function: spec }: FunctionTool,
    rawInput: unknown,
    options: InvokeOptions,
  ): Promise<Outcome> {
    const args = z.record(z.string(), z.unknown()).safeParse(rawInput ?? {});
    if (!args.success) return failure(invalidInput(name, args.error));
    const change: Change = {
      tool: name,
      ceiling: 'destructive',
      input: args.data,
      plan: {
        summary: await describeCall(spec, args.data, contextFor(name, options)),
        calls: [{ fn: spec.name, args: args.data }],
      },
      report: async ([raw]) => ({
        ...fitResult(raw, {}, maxResultChars, riskOf(spec, args.data) === 'read'),
      }),
    };
    return carryOut(change, options);
  }

  async function carryOut(change: Change, options: InvokeOptions): Promise<Outcome> {
    const { tool, input, plan } = change;
    const caller: Caller = { tool, ceiling: change.ceiling, signal: options.signal };
    // Check everything first, so that a refusal never leaves a change half done.
    const checked: CheckedStep[] = [];
    for (const planned of plan.calls) checked.push(await steps.check(planned, caller));

    if (checked.some((step) => step.needsConfirmation)) {
      const proposal = { tool, input, summary: plan.summary, steps: checked };
      const digest = digestOf(proposal);
      if (options.approved !== digest) {
        return { kind: 'confirm', message: confirmMessage(proposal, site, url), digest };
      }
    }
    return perform(change, checked, caller);
  }

  async function perform(change: Change, checked: CheckedStep[], caller: Caller): Promise<Outcome> {
    const results: unknown[] = [];
    try {
      for (const step of checked) {
        caller.signal.throwIfAborted();
        results.push(await steps.perform(step, caller));
      }
      return { kind: 'ok', data: await change.report(results) };
    } catch (error) {
      const known = toMoodleError(error, change.tool, caller.signal);
      const changed = checked.slice(0, results.length).some((step) => step.risk !== 'read');
      if (!changed) return failure(known);
      const reason = afterChange(known, results.length, checked.length);
      return { kind: 'error', error: reason, changed };
    }
  }

  return {
    site,
    tools: registry.tools,
    instructions: buildInstructions(registry.tools, site),
    async invoke(tool, input, options) {
      try {
        return await ('function' in tool
          ? runFunction(tool, input, options)
          : runCurated(tool, input, options));
      } catch (error) {
        return failure(toMoodleError(error, tool.name, options.signal));
      }
    },
  };
}

function failure(error: MoodleError): Outcome {
  return { kind: 'error', error, changed: false };
}

function requireFit(data: Data, maxChars: number): Data {
  const size = JSON.stringify(data).length;
  if (size <= maxChars) return data;
  throw new MoodleError(
    'result_too_large',
    `The result has ${size} characters; at most ${maxChars} are allowed.`,
    { hint: 'Ask for less: a smaller part, a filter or a lower limit.' },
  );
}
