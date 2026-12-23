import type { McpServerFactory } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';

/** Serves one client on stdin and stdout. The process may exit once the client closes stdin. */
export function serveOverStdio(factory: McpServerFactory): { close(): Promise<void> } {
  return serveStdio(factory, { onerror: (error) => console.error(error.message) });
}
