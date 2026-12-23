import type { TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  Client,
  type ElicitResult,
  StreamableHTTPClientTransport,
  type Transport,
} from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { createServerFactory } from '../../src/mcp/server.ts';
import { type FakeApplication, fakeApplication } from './fake-application.ts';

export type Era = 'modern' | 'legacy';
export const ERAS: Era[] = ['modern', 'legacy'];

/** What the person does with each question; leave out for a client that cannot ask. */
export type Person = (question: string) => ElicitResult['action'];

const SERVER_SCRIPT = fileURLToPath(new URL('./stdio-server.ts', import.meta.url));

export async function connectOverHttp(
  t: TestContext,
  era: Era,
  options: { app?: FakeApplication; person?: Person; fetch?: FetchHook } = {},
): Promise<{ client: Client; app: FakeApplication }> {
  const app = options.app ?? fakeApplication();
  const handler = createMcpHandler(createServerFactory(app, { version: '0.0.0' }));
  const send = (request: Request) => handler.fetch(request);
  const transport = new StreamableHTTPClientTransport(new URL('http://test.local/mcp'), {
    fetch: (url, init) => {
      const request = new Request(url, init);
      return options.fetch ? options.fetch(request, send) : send(request);
    },
  });
  return { client: await connect(t, era, transport, options.person), app };
}

/** Lets a test change what the client sends. */
export type FetchHook = (
  request: Request,
  send: (request: Request) => Promise<Response>,
) => Promise<Response>;

export async function connectOverStdio(
  t: TestContext,
  era: Era,
  options: { args?: string[]; person?: Person } = {},
): Promise<Client> {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [SERVER_SCRIPT, ...(options.args ?? [])],
  });
  return connect(t, era, transport, options.person);
}

export async function connect(
  t: TestContext,
  era: Era,
  transport: Transport,
  person: Person | undefined,
): Promise<Client> {
  const client = new Client(
    { name: 'test', version: '0.0.0' },
    {
      capabilities: person ? { elicitation: { form: {} } } : {},
      ...(era === 'modern' && { versionNegotiation: { mode: 'auto' as const } }),
    },
  );
  if (person) {
    client.setRequestHandler('elicitation/create', (request) => {
      const action = person(request.params.message);
      return action === 'accept' ? { action, content: {} } : { action };
    });
  }
  await client.connect(transport);
  t.after(() => client.close());
  return client;
}
