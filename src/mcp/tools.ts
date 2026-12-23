import {
  fromJsonSchema,
  type JsonSchemaType,
  type jsonSchemaValidator,
  type JsonSchemaValidator,
  type ToolAnnotations,
} from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import type { Risk } from '../catalog/types.ts';
import type { AnyTool, CuratedTool, FunctionTool } from '../tools/types.ts';

/**
 * The application validates input and applies zod transforms. If the SDK did so too, a transformed
 * value (an ISO time turned into seconds) would be parsed twice and rejected the second time.
 */
const leaveToApplication: jsonSchemaValidator = {
  getValidator<T>(): JsonSchemaValidator<T> {
    return (input) => ({ valid: true, data: input as T, errorMessage: undefined });
  },
};

/** What a client sees of a tool. Converting schemas is slow, so do this once, not per request. */
export function describeTool(tool: AnyTool) {
  return 'function' in tool ? describeFunction(tool) : describeCurated(tool);
}

function describeCurated(tool: CuratedTool) {
  return {
    title: tool.title,
    description: tool.description,
    inputSchema: publish(z.toJSONSchema(tool.input.strict(), { io: 'input', override: shorten })),
    outputSchema: publish(z.toJSONSchema(tool.output, { io: 'output', override: shorten })),
    annotations: annotate(tool.risk, false),
  };
}

function describeFunction({ function: fn }: FunctionTool) {
  const risk = fn.riskByArgument ? 'destructive' : fn.risk;
  return {
    title: fn.name,
    description:
      `${fn.description}\n\nMoodle function ${fn.name}, called as is: Moodle's own argument names, instance ids and Unix times.`.trim(),
    inputSchema: publish(fn.input),
    annotations: annotate(risk, fn.flags.includes('external')),
  };
}

/**
 * Leaves out what a model cannot use but pays for in every conversation: the pattern that repeats a
 * named format, and the largest safe integer as a limit. The application still checks both.
 */
function shorten({ jsonSchema }: { jsonSchema: z.core.JSONSchema.BaseSchema }): void {
  if (jsonSchema.format !== undefined) delete jsonSchema.pattern;
  if (jsonSchema.maximum === Number.MAX_SAFE_INTEGER) delete jsonSchema.maximum;
  if (jsonSchema.minimum === Number.MIN_SAFE_INTEGER) delete jsonSchema.minimum;
}

function publish(schema: object) {
  return fromJsonSchema(schema as JsonSchemaType, leaveToApplication);
}

/** Every hint is stated because the protocol's defaults describe the worst case. */
function annotate(risk: Risk, openWorld: boolean): ToolAnnotations {
  return {
    readOnlyHint: risk === 'read',
    destructiveHint: risk === 'destructive',
    idempotentHint: risk === 'read',
    openWorldHint: openWorld,
  };
}
