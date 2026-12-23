import {
  type CallToolResult,
  CLIENT_CAPABILITIES_META_KEY,
  type ClientCapabilities,
  type InputRequiredResult,
  McpServer,
  type McpServerFactory,
  type ServerContext,
} from '@modelcontextprotocol/server';
import type { Application, InvokeOptions } from '../app/types.ts';
import type { AnyTool } from '../tools/types.ts';
import { type Approvals, canAskPerson, cannotAsk, createApprovals, REFUSED } from './confirm.ts';
import { availablePrompts, registerPrompt } from './prompts.ts';
import { findCourseTool, registerCourseResource } from './resources.ts';
import { describeFailure, errorResult } from './results.ts';
import { describeTool } from './tools.ts';

/** Lists are fixed for the life of the process, but a restart may change them. */
const LIST_CACHE = { ttlMs: 300_000, cacheScope: 'private' } as const;
const FIXED_LIST = { listChanged: false };

/** Runs once per HTTP request, so everything that can be prepared is prepared here, once. */
export function createServerFactory(
  app: Application,
  options: { version: string },
): McpServerFactory {
  const tools = app.tools.map((tool) => ({ tool, description: describeTool(tool) }));
  const prompts = availablePrompts(new Set(app.tools.map((tool) => tool.name)));
  const courseTool = findCourseTool(app.tools);
  const approvals = createApprovals();

  return () => {
    const server = new McpServer(
      {
        name: 'moodle-mcp-server',
        title: `Moodle: ${app.site.siteName}`,
        version: options.version,
      },
      {
        instructions: app.instructions,
        capabilities: {
          tools: FIXED_LIST,
          ...(prompts.length > 0 && { prompts: FIXED_LIST }),
          ...(courseTool && { resources: FIXED_LIST }),
        },
        cacheHints: {
          'tools/list': LIST_CACHE,
          'prompts/list': LIST_CACHE,
          'resources/list': LIST_CACHE,
          'resources/templates/list': LIST_CACHE,
          'resources/read': { ttlMs: 0, cacheScope: 'private' },
        },
        requestState: { verify: approvals.verify },
        // The SDK's default logger can write to stdout, which belongs to the protocol on stdio.
        logger: { warn: (...parts: unknown[]) => console.error(...parts) },
      },
    );
    for (const { tool, description } of tools) {
      server.registerTool(tool.name, description, (input: unknown, ctx: ServerContext) =>
        callTool({ app, tool, input, ctx, approvals, client: clientCapabilities(server, ctx) }),
      );
    }
    for (const prompt of prompts) registerPrompt(server, prompt);
    if (courseTool) registerCourseResource(server, app, courseTool);
    return server;
  };
}

interface ToolCall {
  app: Application;
  tool: AnyTool;
  input: unknown;
  ctx: ServerContext;
  approvals: Approvals;
  client: ClientCapabilities | undefined;
}

async function callTool(call: ToolCall): Promise<CallToolResult | InputRequiredResult> {
  const { app, tool, input, ctx, approvals, client } = call;
  const answer = approvals.answer(ctx, tool.name, input);
  if (answer.kind === 'refused') return errorResult(REFUSED);

  const approved = answer.kind === 'approved' ? answer.digest : undefined;
  const outcome = await app.invoke(tool, input, {
    signal: ctx.mcpReq.signal,
    progress: progressReporter(ctx),
    ...(approved !== undefined && { approved }),
  });
  // `content` is left out so that the SDK adds a text copy for clients that ignore structured data.
  if (outcome.kind === 'ok') return { structuredContent: outcome.data } as CallToolResult;
  if (outcome.kind === 'error') return errorResult(describeFailure(outcome));
  if (!canAskPerson(client)) return errorResult(cannotAsk(outcome.message));

  const message =
    answer.kind === 'approved'
      ? `This changed since you approved it, so nothing was done yet. Please check it again.\n\n${outcome.message}`
      : outcome.message;
  return approvals.ask({ tool: tool.name, input, digest: outcome.digest, message });
}

/**
 * Newer clients state their capabilities with each request, older ones once per connection. An older
 * client over HTTP has no connection, so nothing is known of it, and indeed it cannot be asked.
 */
function clientCapabilities(server: McpServer, ctx: ServerContext): ClientCapabilities | undefined {
  const envelope: { [CLIENT_CAPABILITIES_META_KEY]?: ClientCapabilities } | undefined =
    ctx.mcpReq.envelope;
  return envelope?.[CLIENT_CAPABILITIES_META_KEY] ?? server.server.getClientCapabilities();
}

function progressReporter(ctx: ServerContext): InvokeOptions['progress'] {
  const progressToken = ctx.mcpReq._meta?.progressToken;
  return async (done, total, message) => {
    if (progressToken === undefined) return;
    await ctx.mcpReq.notify({
      method: 'notifications/progress',
      params: { progressToken, progress: done, total, ...(message !== undefined && { message }) },
    });
  };
}
