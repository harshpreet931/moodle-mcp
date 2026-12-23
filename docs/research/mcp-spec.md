# MCP specification and TypeScript SDK: state as of 2026-12-22

Audience: whoever designs the Moodle MCP server.

**How claims are marked**

- `[spec:<path>]` = `https://modelcontextprotocol.io/specification/2026-07-28/<path>`.
- `[dts:<file>:<line>]` = file in `dist/` of the published npm tarball `@modelcontextprotocol/server@2.6.0`. Hashed file names change per release.
- `[docs:<path>]` = `docs/<path>` in `github.com/modelcontextprotocol/typescript-sdk` at tag `v2.6.0`.
- **RAN** = I executed it against the published packages (server/client 2.6.0, node 2.1.3, express 2.0.3, zod 4.6.7, TypeScript 7.1.2, Node 23.10.0).
- **INFERENCE** / **UNVERIFIED** = what it says.

## 1. Decision summary

| Question | Answer |
| --- | --- |
| Latest stable spec | **2026-07-28**. `/specification/latest` redirects to it. The draft after it has two small entries only (`/specification/draft/changelog`). |
| Which SDK | **`@modelcontextprotocol/server` 2.x** (2.6.0, published 2026-12-17). |
| Why not `@modelcontextprotocol/sdk` 1.32.3 | Its newest protocol is 2025-11-25 (`dist/esm/types.js:46-48`). The README promises v1 fixes for "at least six months" after the v2 release of 2026-07-27, i.e. a guarantee that runs out around the end of January 2027. |
| Old clients | One factory serves both 2026-07-28 and 2024-10-07..2025-11-25. No v1 dependency needed. |
| Schema library | Zod 4 (`^4.2.0` is a hard dependency of the SDK). |
| Node | SDK: `>=20`. Recommended project floor: `>=22.12`, primary target 24 LTS (section 9). |

## 2. Packages

| Package | Version | Need | Notes |
| --- | --- | --- | --- |
| `@modelcontextprotocol/server` | 2.6.0 | runtime | Subpaths: `.`, `/stdio`, `/ext/tasks`, `/ext/skills`(`/node`), `/ext/events`(`/node`), `/validators/ajv`, `/validators/cf-worker`. ESM and CJS. |
| `@modelcontextprotocol/node` | 2.1.3 | runtime (HTTP) | `toNodeHandler`, Host/Origin guards. Peer: server `^2.6.0`. |
| `@modelcontextprotocol/express` | 2.0.3 | optional | `createMcpExpressApp`, `requireBearerAuth`, `mcpAuthMetadataRouter`. Must be upgraded together with server: 2.0.1 does not forward `expectedResource` [docs:serving/authorization.md]. |
| `@modelcontextprotocol/hono` / `fastify` | 2.0.2 / 2.0.1 | alternative | Peer server `^2.3.0`. |
| `@modelcontextprotocol/client` | 2.6.0 | dev | Test client; also exports `InMemoryTransport`. |
| `@modelcontextprotocol/core` | 2.6.0 | transitive | Pinned exactly by server. |
| `@modelcontextprotocol/conformance` | 0.2.0 | dev/CI | Official conformance suite. |
| `@modelcontextprotocol/inspector` | 2.20.0 | dev, via npx | Needs Node `^22.23.4 \|\| ^24.22.1 \|\| >=26.12.1`. |
| `@modelcontextprotocol/ext-apps` | 2.2.0 | optional | MCP Apps UI. |
| `@modelcontextprotocol/server-legacy` | 2.6.0 | **avoid** | Deprecated on npm. Frozen SSE transport and OAuth AS helpers. |

`core`, `client`, `server`, `server-legacy`, `codemod` release in lockstep; semver applies; dropping a protocol revision or a Node LTS is a breaking change (`VERSIONING.md`). Extension APIs are explicitly `@experimental` and may change in a minor release.

## 3. Spec 2026-07-28: what changed from 2025-11-25

Source unless noted: `[spec:changelog]`.

**The protocol is now stateless**

- No `initialize`/`initialized`. Every request carries `_meta["io.modelcontextprotocol/protocolVersion"]` and `.../clientCapabilities`; `.../clientInfo` is SHOULD.
- `server/discover` is mandatory for servers.
- No `Mcp-Session-Id`. Cross-call state must be an explicit handle passed as a tool argument.
- `tools/list` MUST NOT vary per connection or as a side effect of other requests. It MAY vary by the authorization on the request. Order SHOULD be deterministic `[spec:server/tools]`.

**Transports**

- Two standard transports: stdio and Streamable HTTP (POST only). The HTTP GET stream, SSE resumability and `Last-Event-ID` are removed.
- Required POST headers: `MCP-Protocol-Version`, `Mcp-Method`, and `Mcp-Name` for `tools/call`, `resources/read`, `prompts/get`. A mismatch with the body is HTTP 400 and `-32020`.
- `x-mcp-header` in a parameter schema mirrors that argument into `Mcp-Param-*`. Do not put it on sensitive parameters.
- Servers MUST validate `Origin` (403 if invalid) and SHOULD bind to localhost when local `[spec:basic/transports/streamable-http]`.
- Cancellation: on HTTP, closing the response stream; on stdio, `notifications/cancelled`.

**Server-to-client interaction**

- Servers can no longer send requests. Elicitation, sampling and roots are returned inside an `input_required` result, and the client retries the call with `inputResponses` (Multi Round-Trip Requests, MRTR). Only `tools/call`, `prompts/get`, `resources/read` support it `[spec:basic/patterns/mrtr]`.
- `requestState` returned by the client is attacker-controlled. It MUST be integrity protected if it affects authorization, access or logic. SHOULD bind principal, TTL and the originating request. That does not give single use.
- Change notifications only flow on a client-opened `subscriptions/listen` stream; it replaces `resources/subscribe`.
- Every result has `resultType` (the SDK handles it).

**Tools and results**

- `inputSchema`/`outputSchema` may use any JSON Schema 2020-12 keyword. `structuredContent` may be any JSON value, not just an object.
- A tool with an `outputSchema` MUST return conforming structured results.
- Tool names SHOULD be 1-128 characters of `[A-Za-z0-9_.-]`.
- Annotation defaults: `readOnlyHint` false, `destructiveHint` **true**, `idempotentHint` false `[spec:schema]`. So an unannotated tool reads as destructive.

**Caching**

- `server/discover`, all lists and `resources/read` MUST carry `ttlMs` and `cacheScope`. `"public"` permits sharing across users, even from an authenticated endpoint `[spec:server/utilities/caching]`. Anything filtered by the user's Moodle permissions must be `"private"`.

**Errors**

- Missing resource is `-32602` (was `-32002`). New: `-32020` HeaderMismatch, `-32021` MissingRequiredClientCapability, `-32022` UnsupportedProtocolVersion.

**Removed**: `ping`, `logging/setLevel`, `notifications/roots/list_changed`, `notifications/elicitation/complete`, `elicitationId`.

**Deprecated** (earliest removal: first revision on or after 2027-07-28) `[spec:deprecated]`: Roots, Sampling, MCP Logging, OAuth Dynamic Client Registration. HTTP+SSE is deprecated too. **Do not build on any of these.** Log to stderr or OpenTelemetry. The lifecycle policy sets a minimum twelve-month deprecation window.

**Earlier revisions**, from each changelog

| Revision | Added |
| --- | --- |
| 2025-11-25 | Icons, tool naming guidance, URL elicitation, incremental scope consent, Client ID Metadata Documents, experimental tasks, JSON Schema 2020-12 default, input validation errors reported as tool errors |
| 2025-06-18 | Structured output, elicitation, resource links, OAuth resource-server model, `title`, completion `context`; batching removed |
| 2025-03-26 | OAuth 2.1, Streamable HTTP, tool annotations, audio, `completions` capability |

## 4. Extensions

Stages from `https://modelcontextprotocol.io/extensions/overview`.

| Extension | Stage | SDK support | Fit for Moodle |
| --- | --- | --- | --- |
| Tasks `io.modelcontextprotocol/tasks` | Beta, destined for Core | `server/ext/tasks` (experimental) | Long jobs such as course copy or bulk operations. Only on 2026-07-28 and only if the client declares it: guard with `declaresTasksExtension(ctx)` and otherwise return an ordinary result. |
| Skills `.../skills` | Beta | `server/ext/skills` | Shipping workflow guides with the server. |
| Events `.../events` | Beta | `server/ext/events` | Later, if at all. |
| MCP Apps `.../ui` | Stable | `ext-apps` | Optional gradebook/quiz views. |
| OAuth Client Credentials, Enterprise-Managed Authorization | Stable | client-side helpers | Service accounts. |

Host support, read from the raw MDX of the [client matrix](https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/docs/extensions/client-matrix.mdx). It is community maintained. **Trap:** the `.md` rendering of that page drops the check marks, so everything looks unsupported.

- Tasks: Claude web, Claude Code, Kiro, Glean, Paperclip, Docker Agent. Not listed: Claude Desktop, VS Code, ChatGPT, Cursor.
- Skills: Claude web, Claude Code, VS Code, Kiro, Glean, OpenCode, Paperclip, Docker Agent; partial in ChatGPT and Cherry Studio.
- Apps: Claude web and Desktop, VS Code, M365 Copilot, Goose, ChatGPT, Cursor, Glean, Paperclip.

Recommendation: core protocol first, extensions behind config flags and an internal adapter.

## 5. The two eras in the SDK

The SDK calls 2024-10-07..2025-11-25 `legacy` and 2026-07-28 `modern`. The entry points take a **factory**, `(ctx: { era, authInfo?, requestInfo? }) => McpServer`.

- `createMcpHandler(factory)`: factory runs **once per HTTP request** `[dts:createMcpHandler-*.d.mts:506]`.
- `serveStdio(factory)`: once per connection (plus possibly a discarded probe instance) `[dts:stdio.d.mts:63]`.
- Legacy is served by default on both; `legacy: 'reject'` turns it off.

Create HTTP pools, caches and the function catalogue **outside** the factory.

Behaviour I observed (RAN):

| Behaviour | Modern HTTP | Legacy HTTP (default stateless) | stdio, both eras |
| --- | --- | --- | --- |
| Tools, resources, prompts, completion, progress | works | works | works |
| `inputRequired` confirmation | works | **fails**: `isError`, "client ... did not declare the required capability" | works |
| Client abort reaches `ctx.mcpReq.signal` | yes | **no**, handler ran to completion | yes |
| Array `structuredContent` | sent as an array | wrapped as `{"result":[...]}`, schema too | not run |

The confirmation gap is documented: per-request legacy serving has no return path for server-to-client requests. Only stdio or a hand-wired sessionful transport has one `[docs:migration/support-2026-07-28.md, "Legacy shim"]`.

**Consequence: destructive-action safety cannot depend on elicitation alone.** Provide a policy that also works without it, for example a config-level write/delete gate plus an explicit confirm argument or a two-step preview tool with a signed token.

Claude Code supports 2026-07-28 since v2.1.323 and declares form and URL elicitation there ([docs](https://code.claude.com/docs/en/mcp)). Protocol support in other hosts: UNVERIFIED.

## 6. Verified snippets

Snippets 6.1-6.10 are reduced from one program that type-checked with `strict`, `exactOptionalPropertyTypes` and `skipLibCheck: false` under TypeScript 7.1.2, and ran (RAN) over in-process HTTP, real HTTP and stdio. The reductions themselves were not recompiled.

### 6.1 Tool with input/output schema and annotations

```ts
import { McpServer, type McpServerFactory } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';

export const buildServer: McpServerFactory = ({ era, authInfo }) => {
  const server = new McpServer({ name: 'moodle', version: '0.0.1' }, {
    instructions: '...',
    cacheHints: { 'tools/list': { ttlMs: 300_000, cacheScope: 'private' } },
    logger: { warn: (...a) => console.error(...a) },   // default is console; keep stdout clean on stdio
  });
  server.registerTool('course_list', {
    title: 'List courses',
    description: 'List courses',
    inputSchema: z.object({ query: z.string().optional().describe('Name filter') }),
    outputSchema: z.object({ courses: z.array(z.looseObject({ id: z.int(), name: z.string() })) }),
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, async ({ query }) => ({ structuredContent: { courses: await find(query) } }));
  return server;
};
```

(The program used `z.object` for the inner course; `looseObject` was run separately, see 7.1.)

`registerTool` signature: `[dts:extension-CgxFc4Af.d.mts:597]`. Passing a raw shape `{ a: z.string() }` is deprecated; pass a schema object.

### 6.2 JSON Schema instead of Zod

For tools generated from Moodle's function metadata:

```ts
import { fromJsonSchema } from '@modelcontextprotocol/server';
server.registerTool('raw', {
  description: '...',
  inputSchema: fromJsonSchema<{ a: number }>({ type: 'object', properties: { a: { type: 'integer' } }, required: ['a'] }),
}, async ({ a }) => ({ content: [{ type: 'text', text: String(a) }] }));
```

Validated with bundled AJV. A bad argument returns `isError: true` with "data/a must be integer" (RAN).

### 6.3 Resource, template, completion of template variables

```ts
import { ResourceTemplate, ResourceNotFoundError } from '@modelcontextprotocol/server';
server.registerResource('course', new ResourceTemplate('moodle://course/{id}', {
  list: async () => ({ resources: courses.map(c => ({ uri: `moodle://course/${c.id}`, name: c.name })) }), // key is required; may be undefined
  complete: { id: v => courses.map(c => String(c.id)).filter(s => s.startsWith(v)) },
}), { mimeType: 'application/json', cacheHint: { ttlMs: 60_000, cacheScope: 'private' } },
async (uri, { id }) => {
  const c = courses.find(x => String(x.id) === id);
  if (!c) throw new ResourceNotFoundError(uri.href);           // -32602 with data.uri
  return { contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(c) }] };
});
```

### 6.4 Prompt with argument completion

```ts
import { completable } from '@modelcontextprotocol/server';
server.registerPrompt('summarise', {
  description: 'Summarise a course',
  argsSchema: z.object({ course: completable(z.string(), v => names.filter(n => n.startsWith(v))) }),
}, ({ course }) => ({ messages: [{ role: 'user', content: { type: 'text', text: `Summarise ${course}` } }] }));
```

The SDK caps completion values at 100 and fills `total`/`hasMore` `[docs:servers/completion.md]`.

### 6.5 Elicitation: confirm before delete

Write it as `inputRequired`. The older push call `ctx.mcpReq.elicitInput` throws on 2026-07-28 requests `[docs:servers/input-required.md]`.

```ts
import { acceptedContent, createRequestStateCodec, inputRequired, inputResponse,
         type CallToolResult, type InputRequiredResult } from '@modelcontextprotocol/server';

const codec = createRequestStateCodec<{ op: string; id: number }>({ key: secret32Bytes, ttlSeconds: 600 });
// new McpServer(info, { requestState: { verify: codec.verify } })
const confirmSchema = z.object({ confirm: z.boolean().meta({ title: 'Yes, delete it' }) });

server.registerTool('course_delete', {
  description: 'Delete a course after confirmation',
  inputSchema: z.object({ id: z.int() }),
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
}, async ({ id }, ctx): Promise<CallToolResult | InputRequiredResult> => {
  const view = inputResponse(ctx.mcpReq.inputResponses, 'confirm');
  if (view.kind === 'elicit' && view.action !== 'accept')
    return { content: [{ type: 'text', text: `not deleted (${view.action})` }] };
  const ok = acceptedContent(ctx.mcpReq.inputResponses, 'confirm', confirmSchema);
  if (!ok) return inputRequired({
    inputRequests: { confirm: inputRequired.elicit({ message: `Delete course ${id}?`, requestedSchema: confirmSchema }) },
    requestState: await codec.mint({ op: 'course_delete', id }),
  });
  const st = ctx.mcpReq.requestState<{ op: string; id: number }>();
  if (st?.op !== 'course_delete' || st.id !== id) throw new Error('state mismatch');
  if (!ok.confirm) return { content: [{ type: 'text', text: 'unchecked' }] };
  /* delete */ return { content: [{ type: 'text', text: `deleted ${id}` }] };
});
```

- Add `bind: ctx => ...` to the codec to tie state to the user; `mint` then needs `ctx` `[dts:index.d.mts:362-397]`. Type-checked and constructed; a full round trip with `bind` was not run.
- The key must be shared by all instances; a random per-process key works only for one process.
- Elicitation schemas are flat primitives only. Never ask for passwords or tokens in form mode `[spec:client/elicitation]`.

### 6.6 Progress and cancellation

```ts
async ({ n }, ctx) => {
  const progressToken = ctx.mcpReq._meta?.progressToken;
  for (let i = 1; i <= n; i++) {
    if (ctx.mcpReq.signal.aborted) break;            // also pass the signal to fetch()
    await step(i);
    if (progressToken !== undefined)
      await ctx.mcpReq.notify({ method: 'notifications/progress', params: { progressToken, progress: i, total: n } });
  }
  return { content: [{ type: 'text', text: 'done' }] };
}
```

A tool with no `inputSchema` receives `ctx` as its **first** argument.

### 6.7 stdio

```ts
import { serveStdio } from '@modelcontextprotocol/server/stdio';
const handle = serveStdio(buildServer);              // handle.close() on SIGINT
```

### 6.8 Streamable HTTP as an OAuth resource server

```ts
import { createMcpExpressApp, getOAuthProtectedResourceMetadataUrl, mcpAuthMetadataRouter,
         requireBearerAuth, type OAuthTokenVerifier } from '@modelcontextprotocol/express';
import { toNodeHandler } from '@modelcontextprotocol/node';
import { createMcpHandler, OAuthError, OAuthErrorCode } from '@modelcontextprotocol/server';

const verifier: OAuthTokenVerifier = { async verifyAccessToken(token) {
  const p = await verify(token);
  if (!p) throw new OAuthError(OAuthErrorCode.InvalidToken, 'bad token');
  return { token, clientId: p.client, scopes: p.scopes, expiresAt: p.exp, resource: url, extra: { sub: p.sub } };
} };  // resource must come from the token's real audience, not a constant

const app = createMcpExpressApp({ host: '127.0.0.1' });   // arms Host and Origin checks on localhost binds
const node = toNodeHandler(createMcpHandler(buildServer));
app.use(mcpAuthMetadataRouter({ oauthMetadata, resourceServerUrl: url }));
app.all('/mcp', requireBearerAuth({ verifier, requiredScopes: ['mcp'], expectedResource: url,
  resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(url) }), (req, res) => void node(req, res, req.body));
```

RAN: missing token gives 401 with `resource_metadata` and `scope`; foreign Origin gives 403; the RFC 9728 document is served.

- `createMcpHandler` itself checks **no** token, Host or Origin. Off localhost, set `allowedHosts`/`allowedOrigins`.
- A verifier that leaves `expiresAt` unset is answered 401.
- Per-tool scopes: `scopeChallenge: requireScopes('grades:write')` gives a 403 step-up before the handler runs (RAN). The tool stays visible in `tools/list`.
- Without Express: `requireBearerAuth` and `oauthMetadataResponse` also exist in `@modelcontextprotocol/server` for fetch-style hosts.

### 6.9 In-process tests

```ts
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
const handler = createMcpHandler(buildServer);
const client = new Client({ name: 't', version: '1' }, {
  capabilities: { elicitation: { form: {} } },
  versionNegotiation: { mode: 'auto' },              // OMITTED = legacy 2025 handshake
});
client.setRequestHandler('elicitation/create', async () => ({ action: 'accept', content: { confirm: true } }));
await client.connect(new StreamableHTTPClientTransport(new URL('http://t.local/mcp'), {
  fetch: (u, i) => handler.fetch(new Request(u, i), { authInfo }),
}));
```

- Test each behaviour in both eras by toggling `versionNegotiation`. `InMemoryTransport.createLinkedPair()` covers **2025-era only** `[docs:testing.md]`; RAN: it negotiated 2025-11-25.
- stdio: `StdioClientTransport` from `@modelcontextprotocol/client/stdio` spawns the real process.
- `npx @modelcontextprotocol/conformance server --url ... [--spec-version 2025-11-25]`.

### 6.10 Dynamic tool list

```ts
const t = server.registerTool('x', { description: '...' }, async () => ({ content: [] }));
t.disable(); t.enable(); t.update({ description: '...' }); t.remove();    // each sends list_changed
if (authInfo?.scopes.includes('admin')) server.registerTool('admin_only', { /* ... */ }, cb); // in the factory
handler.notify.toolsChanged();                                            // HTTP: publish through the handler
```

All of these type-check and execute; I observed delivered `list_changed` notifications only for `disable()` and a new registration, on a 2025-era connection. Multi-process HTTP needs a shared `ServerEventBus`.

## 7. Gotchas that shape the design

1. **Extra fields break strict output schemas.** `z.object` advertises `additionalProperties: false`. The server validates but sends the value unstripped, so an unexpected extra field passes on the server and the **SDK client rejects the call** (RAN, both eras). Moodle responses can grow, so use `z.looseObject` or project the result to known fields.
2. **Output mismatch hides good data.** A wrong type turns the entire call into `isError` (RAN). Keep output schemas honest about nullable and optional fields.
3. **Omit `content` when `structuredContent` is returned.** The SDK then fills in a JSON text block. Returning `content: []` sends nothing readable to clients that ignore structured content (RAN).
4. **No built-in list pagination.** `McpServer` returns all enabled tools in one response `[dts package: mcp-BsZdsxbD.mjs:1401]`. You can override with `server.server.setRequestHandler('tools/list', ...)`; that worked, and the client follows cursors (RAN).
5. **Scale is a context problem, not a CPU problem.** 700 small synthetic tools: about 8 ms to build per request, about 23 ms for `tools/list`, but a 234 KB list (RAN). Real Moodle schemas will be larger. Curate tools and offer search/describe/call meta-tools for the long tail.
6. **Client output limits.** Claude Code defaults to 25,000 tokens and saves text over 50,000 characters to a file ([docs](https://code.claude.com/docs/en/mcp)). Paginate and offer field selection.
7. **Do not implement progressive tool loading as session state.** The spec forbids `tools/list` varying as a side effect of other calls. Vary by configuration or by authorization.
8. **Unknown tool names** give a protocol error `-32602`, while thrown handler errors become `isError` text from `error.message`. Sanitise messages so tokens never leak.
9. **Every tool and prompt needs a description.** The conformance suite fails lists without one (RAN).

## 8. Authorization and Moodle

- An MCP server is an OAuth 2.1 **resource server**. It must publish RFC 9728 metadata and validate that a token was issued for it `[spec:basic/authorization]`.
- It **MUST NOT pass through** the client's token to upstream APIs `[spec:basic/authorization/security-considerations]`. INFERENCE: accepting a Moodle web-service token as the MCP bearer and forwarding it is the prohibited pattern; it also has no audience and would need an invented `expiresAt`.
- stdio SHOULD take credentials from the environment instead.

Suggested modes:

| Mode | MCP side | Moodle side |
| --- | --- | --- |
| stdio (default) | none | token from env or config |
| HTTP, single tenant | external OAuth server, or loopback only | server-held service token |
| HTTP, multi-user | external OAuth server, `sub` in `authInfo.extra` | per-user Moodle token looked up in a server-side vault; URL-mode elicitation can link accounts |

The SDK has no supported authorization server; its old helpers are frozen in `server-legacy`.

## 9. Toolchain

- Node schedule (`nodejs/Release/schedule.json`): 20 ended 2026-04-30; 22 ends 2027-04-30; 24 ends 2028-04-30; 26 ends 2029-04-30; 23 and 25 are already ended.
- Vitest 5.1.2 needs `^22.12.0 || ^24.0.0 || >=26.0.0`. **The local machine runs Node 23.10.0**, which is end-of-life and outside the ranges of both Vitest 5 and Inspector 2.20.
- npm `latest`: TypeScript 7.1.2, Zod 4.6.7. TypeScript 6+ needs `"types": ["node"]` (server README).
- Keep exactly one `zod` in the tree; two copies cause `TS2589` `[docs:troubleshooting.md]`.
- Schema libraries: any Standard Schema that can emit JSON Schema. Zod 4 and ArkType work directly, Valibot through `@valibot/to-json-schema` `[docs:advanced/schema-libraries.md]`. Only Zod and `fromJsonSchema` were run.

## 10. Conformance spot check

I ran selected scenarios on my demo server at 2026-07-28 (RAN): `caching` 8/8, `dns-rebinding-protection` 2/2, `http-header-validation` 14/14, `resources-list` 2/2, `sep-2164-resource-not-found` 4/4, `server-stateless` 24/28.

`tools-list` and `prompts-list` each failed one check, with descriptions missing in my demo. The four `server-stateless` failures probably come from fixture tools the suite expects (names such as `test_missing_capability` appear in its source); I did not confirm that. For CI, run the suite against a small fixture server that shares the real transport and auth wiring, with an `--expected-failures` baseline.

## 11. Recommendations

1. Build on server 2.x. Keep `McpServer` types at the edge: the core exposes its own tool definition type and one adapter registers it.
2. One `buildServer(ctx)` factory for stdio and HTTP; shared state at module or app scope.
3. Serve both eras by default, with a config switch for modern-only.
4. Layered write safety: read-only default, allow/deny by function, annotations, elicitation when available, explicit fallback when not.
5. `cacheScope: 'private'` everywhere unless content is provably identical for all users.
6. No sampling, roots, MCP logging, SSE or DCR.
7. Tasks behind a flag with a synchronous fallback.
8. Run the test suite in both eras and over spawned stdio; add conformance to CI.

## 12. Open questions

- Which hosts besides Claude Code speak 2026-07-28 today? This decides how much the legacy HTTP confirmation gap matters.
- Is sessionful legacy HTTP worth supporting to get elicitation there? It needs session storage, limits and affinity. I suggest no for v1.
- Which authorization server will multi-user HTTP deployments use, and how are Moodle tokens linked to its users?
- Exact end date of v1 SDK maintenance: only "at least six months" is stated.
