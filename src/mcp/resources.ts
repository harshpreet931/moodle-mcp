import {
  type McpServer,
  ResourceNotFoundError,
  ResourceTemplate,
} from '@modelcontextprotocol/server';
import type { Application } from '../app/types.ts';
import type { AnyTool } from '../tools/types.ts';
import { describeFailure } from './results.ts';

export function findCourseTool(tools: readonly AnyTool[]): AnyTool | undefined {
  return tools.find((tool) => tool.name === 'moodle_get_course');
}

/** Lets a person attach a course outline to a conversation. Same access rules as the tool. */
export function registerCourseResource(
  server: McpServer,
  app: Application,
  courseTool: AnyTool,
): void {
  server.registerResource(
    'course',
    // Not listed: courses are found with tools, and a list here would cost a call to Moodle.
    new ResourceTemplate('moodle://course/{course_id}', { list: undefined }),
    {
      title: 'Course outline',
      description: 'Sections and activities of one Moodle course, by course id.',
      mimeType: 'application/json',
    },
    async (uri, { course_id: id }, ctx) => {
      if (typeof id !== 'string' || !/^\d+$/.test(id)) throw new ResourceNotFoundError(uri.href);
      const outcome = await app.invoke(
        courseTool,
        { course_id: Number(id) },
        { signal: ctx.mcpReq.signal, progress: async () => {} },
      );
      if (outcome.kind === 'confirm') throw new Error('Reading a course cannot need approval.');
      if (outcome.kind === 'error') {
        if (outcome.error.kind === 'not_found') throw new ResourceNotFoundError(uri.href);
        throw new Error(describeFailure(outcome));
      }
      const text = JSON.stringify(outcome.data);
      return { contents: [{ uri: uri.href, mimeType: 'application/json', text }] };
    },
  );
}
