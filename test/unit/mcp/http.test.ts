import assert from 'node:assert/strict';
import { request as httpRequest } from 'node:http';
import { type TestContext, test } from 'node:test';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { type HttpConfig, serveOverHttp } from '../../../src/mcp/http.ts';
import { createServerFactory } from '../../../src/mcp/server.ts';
import { Secret } from '../../../src/moodle/secret.ts';
import { fakeApplication } from '../../protocol/fake-application.ts';

const BEARER = 'not-a-real-credential';
const ORIGIN = 'https://chat.example.org';

const LIST_TOOLS = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' });

async function start(t: TestContext, config: Partial<HttpConfig> = {}) {
  let factoryRuns = 0;
  const factory = createServerFactory(fakeApplication(), { version: '0.0.0' });
  const server = await serveOverHttp(
    (context) => {
      factoryRuns += 1;
      return factory(context);
    },
    {
      kind: 'http',
      host: '127.0.0.1',
      port: 0,
      bearer: new Secret(BEARER),
      allowedHosts: ['mcp.example.org'],
      allowedOrigins: [ORIGIN],
      ...config,
    },
  );
  t.after(() => server.close());
  return { url: server.url, close: server.close, factoryRuns: () => factoryRuns };
}

/** `fetch` does not allow setting Host, so requests are made with node:http. */
function post(
  url: string,
  headers: Record<string, string>,
  { method = 'POST', body = LIST_TOOLS } = {},
): Promise<{ status: number | undefined; headers: Record<string, unknown>; body: string }> {
  return new Promise((resolve, reject) => {
    const request = httpRequest(
      url,
      {
        method,
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          ...headers,
        },
      },
      (response) => {
        let text = '';
        response.setEncoding('utf8');
        response.on('data', (chunk: string) => (text += chunk));
        response.on('end', () =>
          resolve({ status: response.statusCode, headers: response.headers, body: text }),
        );
      },
    );
    request.on('error', reject);
    request.end(body);
  });
}

const authorization = `Bearer ${BEARER}`;

test('the official client works through the real server', async (t) => {
  const { url } = await start(t);
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(url), {
      requestInit: { headers: { authorization } },
    }),
  );
  t.after(() => client.close());
  assert.ok((await client.listTools()).tools.length > 0);
});

test('requests with a wrong Host, Origin or bearer never reach the MCP handler', async (t) => {
  const { url, factoryRuns } = await start(t);
  const refused: [number, Record<string, string>][] = [
    [403, { authorization, host: 'evil.example.com' }],
    [403, { authorization, origin: 'https://evil.example.com' }],
    [403, { authorization, origin: 'null' }],
    // The scheme and port are part of an origin.
    [403, { authorization, origin: 'http://chat.example.org' }],
    [401, {}],
    [401, { authorization: 'Bearer wrong' }],
    [401, { authorization: `Basic ${BEARER}` }],
  ];
  for (const [status, headers] of refused) {
    assert.equal((await post(url, headers)).status, status, JSON.stringify(headers));
  }
  assert.equal(factoryRuns(), 0);
});

test('Host and Origin are judged before the bearer', async (t) => {
  const { url } = await start(t);
  assert.equal((await post(url, { host: 'evil.example.com' })).status, 403);
  assert.equal((await post(url, { origin: 'https://evil.example.com' })).status, 403);
});

test('configured hosts and origins are admitted', async (t) => {
  const { url } = await start(t);
  const reply = await post(url, { authorization, host: 'mcp.example.org', origin: ORIGIN });
  assert.equal(reply.status, 200);
  assert.equal(reply.headers['access-control-allow-origin'], ORIGIN);
});

test('a browser may ask permission first, but only from an allowed origin', async (t) => {
  const { url } = await start(t);
  const headers = { 'access-control-request-headers': 'authorization,mcp-method' };
  const options = { method: 'OPTIONS', body: '' };
  const allowed = await post(url, { ...headers, origin: ORIGIN }, options);
  assert.equal(allowed.status, 204);
  assert.equal(allowed.headers['access-control-allow-headers'], 'authorization,mcp-method');
  const foreign = await post(url, { ...headers, origin: 'https://evil.example.com' }, options);
  assert.equal(foreign.status, 403);
});

test('health is public and reveals nothing', async (t) => {
  const { url } = await start(t);
  const reply = await post(
    url.replace('/mcp', '/healthz'),
    { host: '10.0.0.8' },
    { method: 'GET' },
  );
  assert.equal(reply.status, 200);
  assert.deepEqual(JSON.parse(reply.body), { status: 'ok' });
});

test('oversized bodies are refused even when their length is not declared', async (t) => {
  const { url, factoryRuns } = await start(t);
  // Barely too long, so that the server has read it all before it answers and no write is cut off.
  const body = JSON.stringify({ padding: 'x'.repeat(1024 * 1024) });
  const reply = await post(url, { authorization, 'transfer-encoding': 'chunked' }, { body });
  assert.equal(reply.status, 413);
  assert.equal(factoryRuns(), 0);
});

test('closing stops new connections', async (t) => {
  const { url, close } = await start(t);
  await close();
  await assert.rejects(post(url, { authorization }), /ECONNREFUSED/);
});
