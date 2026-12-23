import { createHash, timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { toNodeHandler } from '@modelcontextprotocol/node';
import {
  createMcpHandler,
  localhostAllowedHostnames,
  type McpServerFactory,
  validateHostHeader,
} from '@modelcontextprotocol/server';
import type { TransportConfig } from '../config/types.ts';
import type { Secret } from '../moodle/secret.ts';

export type HttpConfig = Extract<TransportConfig, { kind: 'http' }>;

/** Node always sets these on requests that a server receives. */
type ServerRequest = IncomingMessage & { method: string; url: string };

/** Files are named by path, never sent inline, so requests are small. */
const MAX_BODY_BYTES = 1024 * 1024;
/** How long running calls may take to finish after a stop signal. */
const DRAIN_MS = 5_000;

export async function serveOverHttp(
  factory: McpServerFactory,
  config: HttpConfig,
): Promise<{ url: string; close: () => Promise<void> }> {
  const onerror = (error: Error) => console.error(error.message);
  const mcp = createMcpHandler(factory, { maxRequestBodySize: MAX_BODY_BYTES, onerror });
  const handleMcp = toNodeHandler(mcp, { maxRequestBodySize: MAX_BODY_BYTES, onerror });
  const admit = gatekeeper(config);

  const server = createServer((req, res) => {
    const path = req.url?.split('?')[0];
    // Before the checks: probes use arbitrary Host headers, and the answer reveals nothing.
    if (path === '/healthz') return sendJson(res, 200, { status: 'ok' });
    if (!admit(req, res)) return;
    if (path !== '/mcp') return refuse(res, 404, 'Not found. The MCP endpoint is /mcp.');
    void handleMcp(req as ServerRequest, res);
  });
  server.listen(config.port, config.host);
  await once(server, 'listening');

  return {
    url: `http://${bracketed(config.host)}:${boundPort(server.address())}/mcp`,
    async close() {
      const closed = once(server, 'close');
      server.close();
      const deadline = setTimeout(() => server.closeAllConnections(), DRAIN_MS);
      await closed;
      clearTimeout(deadline);
      await mcp.close();
    },
  };
}

/** Answers the request itself and returns false unless it may reach the MCP handler. */
function gatekeeper(config: HttpConfig) {
  const hosts = [...localhostAllowedHostnames(), bracketed(config.host), ...config.allowedHosts];
  const isBearer = config.bearer && bearerCheck(config.bearer);

  return (req: IncomingMessage, res: ServerResponse): boolean => {
    if (!validateHostHeader(req.headers.host, hosts).ok) {
      refuse(res, 403, 'This Host is not allowed.');
      return false;
    }
    const { origin } = req.headers;
    if (origin !== undefined) {
      if (!config.allowedOrigins.includes(origin)) {
        refuse(res, 403, 'This Origin is not allowed.');
        return false;
      }
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      // Browsers send this question without credentials, so it must be answered before the bearer.
      if (req.method === 'OPTIONS') {
        answerPreflight(req, res);
        return false;
      }
    }
    if (isBearer && !isBearer(req.headers.authorization)) {
      res.setHeader('WWW-Authenticate', 'Bearer');
      refuse(res, 401, 'A valid bearer token is required.');
      return false;
    }
    return true;
  };
}

/** Compares digests, which have equal length, so that timing reveals nothing about the token. */
function bearerCheck(bearer: Secret): (header: string | undefined) => boolean {
  const expected = digest(bearer.reveal());
  return (header) => {
    const [, token] = /^Bearer +(\S+)$/i.exec(header ?? '') ?? [];
    return token !== undefined && timingSafeEqual(digest(token), expected);
  };
}

function digest(value: string): Buffer {
  return createHash('sha256').update(value).digest();
}

function answerPreflight(req: IncomingMessage, res: ServerResponse): void {
  res.setHeader('Access-Control-Allow-Methods', 'POST');
  const headers = req.headers['access-control-request-headers'];
  if (headers) res.setHeader('Access-Control-Allow-Headers', headers);
  res.writeHead(204).end();
}

function refuse(res: ServerResponse, status: number, message: string): void {
  sendJson(res, status, { jsonrpc: '2.0', id: null, error: { code: -32000, message } });
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
}

function bracketed(host: string): string {
  return host.includes(':') && !host.startsWith('[') ? `[${host}]` : host;
}

function boundPort(address: ReturnType<ReturnType<typeof createServer>['address']>): number {
  if (address === null || typeof address === 'string') throw new Error('Not listening on a port.');
  return address.port;
}
