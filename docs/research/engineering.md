# Engineering foundations

Checked 2026-12-22. Moodle paths are relative to the Moodle 5.3.2 source root (`public/` is the web root).
Versions come from `npm view <package>` on that date. "UNVERIFIED" marks anything not confirmed from a primary source.

## 1. Decisions at a glance

| Area | Decision | Why |
|---|---|---|
| Runtime | `engines.node: ">=24.12"`; CI on 24 and 26; Docker on 26 | Node 22 ends 2027-04-30, 24 ends 2028-04-30, 26 (LTS since 2026-10-28) ends 2029-04-30 [N1] |
| Language | TypeScript 7.1, `strict`, `erasableSyntaxOnly` | Node 24.12+ runs `.ts` directly; type stripping is Stable there [N2] |
| Module format | ESM only | One output format; Node >=24 can `require()` ESM if anyone must |
| Build | `tsc` only, no bundler | A CLI/server has nothing to gain from bundling (section 2.3) |
| Package manager | npm 12, one package, no workspaces | No extra tool for contributors; npm 12 blocks dependency install scripts [N3] |
| MCP SDK | `@modelcontextprotocol/server` 2.x plus `/node` for HTTP | Implements spec 2026-07-28; the v1 `sdk` package is the old line |
| Lint | `oxlint` + `oxlint-tsgolint` | typescript-eslint does not accept TypeScript 7 (section 2.4) |
| Format | `prettier` | `oxfmt` is still 0.x |
| Tests | `node:test` + `node:assert` + `fast-check` | Stable in Node 24 and 26; no Vite dependency tree |
| Validation | `zod` 4 for config; raw JSON Schema for generated tools | zod is already an SDK dependency; the SDK exports `fromJsonSchema` |
| Config file | JSON with a published `$schema` | No parser dependency; editors give completion |
| HTTP to Moodle | built-in `fetch` | No dependency |
| Release | release-please, npm trusted publishing, GHCR image | No long-lived npm token |
| Our licence | Apache-2.0; the plugin GPL-3.0-or-later (section 7) | We ship our own descriptions, none of Moodle's |

Runtime dependencies: `@modelcontextprotocol/server`, `@modelcontextprotocol/node`, `zod`. Adding a fourth needs a written reason.

## 2. Toolchain

### 2.1 Versions on npm

| Package | Version | Note |
|---|---|---|
| @modelcontextprotocol/server, client, core | 2.6.0 | Apache-2.0, Node >=20, server has 3 deps |
| @modelcontextprotocol/node | 2.1.3 | depends on hono and @hono/node-server |
| @modelcontextprotocol/sdk (v1) | 1.32.3 | 17 deps; do not start here |
| @modelcontextprotocol/conformance | 0.2.0 | pre-1.0: pin exactly |
| @modelcontextprotocol/inspector | 2.20.0 | Node ^22.23.4, ^24.22.1 or >=26.12.1 |
| typescript | 7.1.2 | 7.1 announced stable 2026-12-17 [T1] |
| zod / fast-check / ajv | 4.6.7 / 5.0.1 / 8.20.0 | fast-check needs Node >=22.12 |
| oxlint / oxlint-tsgolint | 1.99.0 / 7.1.2000 | |
| prettier / oxfmt / @biomejs/biome | 3.10.3 / 0.84.0 / 2.6.11 | |
| typescript-eslint | 8.77.0 | peer `typescript >=4.8.4 <6.1.0` |
| vitest | 5.1.2 | Node ^22.12, ^24 or >=26; peer vite 6-8 |
| npm / pnpm | 12.2.3 / 12.30.1 | |
| tsdown / tsup / esbuild | 0.23.11 / 9.0.0 / 0.28.2 | not needed |
| release-please / @changesets/cli / semantic-release | 17.13.1 / 3.2.0 / 26.0.3 | |
| knip / publint | 6.57.0 / 0.3.25 | |
| @opentelemetry/api / pino | 1.10.0 / 10.4.0 | the server SDK pins otel api ~1.9.0 |

**Machine blocker:** the development machine has Node 23.10.0 and npm 10.9.2. Node 23 ended 2025-06-01, is outside Vitest 5's range and below the Inspector's. In this research `npm pack @modelcontextprotocol/inspector` on it fetched 2.13.0, not 2.20.0. The likely cause is npm choosing by engine range. Install Node 26 (26.15.1) before development; commit `.nvmrc`.

### 2.2 Runtime policy

Support every Node line in Active or Maintenance LTS, except a line with under six months left at a major release. Dropping a line is a semver-major. The SDK follows the same rule: dropping an LTS line requires a major [M1].

### 2.3 Build

- Develop and test by running `.ts` in Node directly. Publish `tsc` output: Node refuses to strip types under `node_modules` [N2].
- Useful compiler options: `module: nodenext`, `erasableSyntaxOnly`, `verbatimModuleSyntax`, `rewriteRelativeImportExtensions`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `types: ["node"]` (the SDK README requires the last for TS >=6).
- Measured on this machine, importing server + stdio took about 60 ms, and server + node + zod occupies 24 MB in `node_modules`. Bundling would save little.
- Ship generated metadata as JSON files and load per component on demand, not as a giant `.ts` file.

### 2.4 Lint

typescript-eslint 8.77.0 still peers on TypeScript below 6.1. The 7.0 support report [T2] is closed, but the published range has not moved. Biome's `noFloatingPromises` is still in its experimental nursery group [B1]. `oxlint-tsgolint` tracks TypeScript 7.1, so use it for floating-promise and unsafe-any rules. Lint is easy to replace; keep the rule set small.

Enforce architecture boundaries with one small `node:test` test over import statements. `dependency-cruiser` has 18 dependencies and is not worth it.

### 2.5 Test runner

`node:test` is Stability 2 in the Node 24 and 26 docs; coverage is still Experimental [N4]. Use coverage as a report plus a floor on the encoder, config and policy modules, not a global target. If the team prefers Vitest it is a sound alternative; the cost is a dev dependency with roughly yearly majors.

### 2.6 Package manager and supply chain

npm 12 defaults: dependency lifecycle scripts blocked unless allowed, git and remote-URL dependencies off [N3]. `min-release-age` defaults to null, so set `min-release-age=3` in `.npmrc` [N5]. pnpm has equivalent protection with a one-day default [P1]. Node 24 and 26 currently bundle npm 11.21.3, so pin npm 12 through `packageManager`/CI.

## 3. Testing

| Layer | What | When |
|---|---|---|
| Unit | encoder, config, policy, redaction, error mapping | every change, under 5 s |
| Property | encoder and redactor, with fast-check | every change |
| Protocol | real server in process with the official client; one stdio smoke test | every change |
| Replay | client against recorded Moodle responses through injected `fetch` | every change |
| Contract | real Dockerised Moodle | pull request on the newest Moodle; nightly on all |
| Conformance | official suite, selected scenarios | pull request |

### 3.1 Encoder properties

Moodle reads flat POST fields (`public/webservice/rest/locallib.php:77-107`). Properties worth asserting:

1. Decoding with a small PHP-style bracket parser returns the original structure, with scalars as strings.
2. Booleans become `1`/`0`. `undefined` is omitted. `null` and empty arrays have one documented behaviour each; PHP form encoding cannot express an empty array.
3. Unicode, `&`, `=`, `[`, `]`, `+`, newline and NUL in values survive.
4. Keys containing `[` or `]` are rejected.
5. No argument can set `wstoken`, `wsfunction`, `moodlewsrestformat` or `moodlewssetting*`. **This is a security property**: these share a namespace with function arguments (`locallib.php:83-106`, `public/webservice/lib.php:1185-1215`).
6. Output is deterministic.

Check the test decoder against real PHP once in the contract suite, so it is not merely consistent with itself.

### 3.2 Contract tests

- Read `MOODLE_TEST_URL` and a token file. The suite does not own containers; a compose file and `npm run moodle:up` do. Skip `testcontainers` (15 deps).
- Version matrix from Moodle's lifecycle [E1]: 5.3 LTS (security to 2029-10-01), 5.2 (2027-10-04), 5.1 (2027-04-19), 4.5 LTS (2027-10-04). 5.0 is already out of support. Start with 5.3 and 4.5.
- Three kinds of assertion: every read function called with seeded arguments returns data matching generated schemas; write functions do create-read-delete round trips; permission tests prove a student token cannot do teacher actions.
- Writes create objects with a unique prefix. Never assert global counts.
- Track coverage as a checked-in list of functions with status `tested`, `schema-only` or `excluded: reason`. With 761 declared functions (section 5.2), claiming all are contract-tested without this list would be false.

### 3.3 Fixtures

Record through a wrapper around the injected `fetch`, only with an explicit flag. Store function, arguments, status and body; never the token or the raw request body. Normalise times and host. Record from the seeded site only, never from a production site. A test greps fixtures for 32-character hex strings and for any host other than the placeholder.

### 3.4 MCP conformance and Inspector

- Conformance 0.2.0 has a frozen `requirements/2026-07-28.yaml` with 37 server scenarios. **Most need fixture tools** such as `test_simple_text` and `test_image_content`, so a product server cannot pass the whole set. Passing them would test the SDK, not us.
- Run by name: `server-stateless`, `tools-list`, `resources-list`, `prompts-list`, `caching`, `dns-rebinding-protection`. Which of these pass without fixtures is UNVERIFIED; confirm in the first spike and record exceptions with `--expected-failures`. The suite takes `--url`, so it covers HTTP only.
- Inspector CLI: use for a stdio smoke test of the packed tarball (`--cli --method tools/list --format json --strict`; the flags are present in the 2.13.0 build). It stores secrets in the OS keychain, or in an unencrypted file when none exists, so give it test tokens only.

## 4. CI, release, image

**Pull request:** `npm ci`, typecheck, lint, format check, tests on Node 24 and 26, one Windows and one macOS job, `publint`, tarball smoke test, contract tests on Moodle 5.3, conformance. **Nightly:** full Moodle matrix and metadata drift check. **Weekly:** grouped dependency updates and CodeQL.

- Pin actions by commit SHA; default `permissions: contents: read`. Latest majors: checkout v7, setup-node v7, docker/login-action v4, docker/build-push-action v7, release-please-action v5.
- release-please, with conventional commits. It opens a reviewable release PR; changesets suits multi-package repositories.
- npm trusted publishing: npm >=11.5.1, Node >=22.14, GitHub-hosted runner. Provenance is automatic only when repository and package are both public. A new publisher configuration expires unless it publishes within 2 days. Afterwards disallow tokens [N6].
- MCP Registry: add `mcpName` and `server.json`. It is still in preview, so make it non-blocking [M2].
- Image: multi-stage, `node:26-slim` (about 87 MB compressed; alpine is about 63 MB), pinned by digest, non-root, read-only root filesystem, no shell entrypoint. Publish amd64 and arm64 with SBOM and provenance attestations.
- Node's permission model is Stable [N7]. In the image, run `node --permission` with read access to the app and config and, on Node 26, `--allow-net`. It is a cheap second barrier; test it in CI.

Semver covers tool names, input schemas, config keys and CLI flags. Removing a tool is major. Metadata refreshes that only add functions are minor.

## 5. Security

### 5.1 Threat model

Assets: Moodle tokens, student records, the ability to write grades and messages. Attackers: a student writing content that staff read through an agent; another tenant on a shared HTTP server; a malicious web page reaching localhost; a compromised dependency.

| # | Threat | Control |
|---|---|---|
| 1 | Prompt injection in posts, submissions, names, filenames, course HTML | No complete server-side fix exists. Read-only by default; writes need explicit opt-in; label user content as untrusted data; accurate `destructiveHint`/`readOnlyHint`; advise separate read and write profiles. |
| 2 | Injected text causes exfiltration through messaging, forum posts or outbound links | Put `core_message_*` and posting in their own toolset, off by default. Never fetch URLs found in content. |
| 3 | Token leak in logs or errors | One redactor on every output path; tokens wrapped in a type whose `toString`/`toJSON` give `[redacted]`; property test. |
| 4 | Token leak in URLs | POST body only (section 5.3). |
| 5 | Moodle error text exposes internals | Moodle adds `debuginfo` when debugging is on (`public/webservice/rest/locallib.php:174-184`). Drop it unless the operator enables debug. |
| 6 | SSRF | Site URLs come only from operator config; tools take a site alias, never a URL. Require https except loopback. `redirect: "manual"`. Downloads must match the site origin and path prefix. |
| 7 | Path traversal | Tools return content or a resource, not arbitrary paths. If local files are enabled, confine to a configured root using `realpath`, reject symlink escape, never use Moodle's filename as a path, create with `wx`. |
| 8 | Resource exhaustion | Limits on response bytes, file size, concurrency and time. The spec says servers MUST validate inputs, control access, rate limit and sanitise outputs [M3]. |
| 9 | Cross-tenant access over HTTP | Section 5.4. |
| 10 | DNS rebinding | Bind 127.0.0.1; validate Origin (spec MUST, 403 when invalid [M4]) and Host. The SDK exports `validateOriginHeader` and `validateHostHeader`. |

### 5.2 Policy must not trust Moodle's labels

A regex count over all `db/services.php` files found 761 function declarations: 382 `write`, 379 `read`. The label is a developer declaration and is sometimes wrong:

- `core_course_set_favourite_courses` is declared `read` (`public/lib/db/services.php:790-795`).
- `core_backup_submit_copy_form` is declared `read` (`public/lib/db/services.php:117-122`).
- `core_competency_create_user_evidence_competency` is declared `read` (`public/lib/db/services.php:2673-2678`).

So a read-only mode built on `type` alone would allow writes. Ship a reviewed override table; for unknown plugin functions, treat a mutating verb in the name as a write whatever the label says.

Deny by default, overridable only by explicit name:

| Function | Reason |
|---|---|
| `tool_mobile_call_external_functions` | Runs any function in the token's service by name (`public/admin/tool/mobile/classes/external.php:530-602`), which **bypasses every per-function policy we have**. Never expose it; internal batching must apply policy to each inner call. |
| `tool_mobile_get_autologin_key` | Issues a browser login key (`public/admin/tool/mobile/db/services.php:58-66`) |
| `tool_mobile_get_tokens_for_qr_login` | Returns a token and private token, and is labelled `read` (same file, 94-103) |
| `core_calendar_get_calendar_export_token`, `tiny_premium_get_api_key` | Return secrets, labelled `read` |

A generic "call any function" tool must go through the same policy check as named tools.

### 5.3 Moodle token facts

- The REST endpoint merges GET and POST (`public/webservice/rest/locallib.php:83`), so `wstoken` can go in the POST body.
- File download reads `token` with `required_param` (`public/webservice/pluginfile.php`), and params prefer `$_POST` (`public/lib/classes/param.php:579-582`). By source, **downloads can POST the token and keep it out of URLs and access logs**. UNVERIFIED on a live site; test it in the first contract run.
- Wrong host in the configured URL makes Moodle redirect (`public/lib/setuplib.php:682-710`). Do not follow it; report "site URL does not match Moodle's wwwroot".
- `login/token.php` rejects credentials in the query string and returns an existing valid token if there is one. Tokens it creates last 12 weeks by default (`public/admin/settings/security.php:132-134`). Do not accept passwords in config; offer at most a `login` command that prints a token once.
- Tokens support expiry and IP restriction (`public/webservice/lib.php:93-112`). Recommend a dedicated service with only the needed functions. That is the real security boundary; our policy is a second layer.
- Moodle records each call as a `webservice_function_called` event (`public/webservice/lib.php:1309`), under the token's owner.

**Surprise:** Moodle 5.3 also has a routed REST API with personal access tokens (`pat_` prefix, scopes, maximum one year; `public/lib/classes/api/token_manager.php`) and OAuth2 bearer support when `league/oauth2-server` is installed (`public/lib/classes/router/middleware/moodle_api_authentication_middleware.php`). Core route coverage looked small in a quick search (user preferences, question bank, templates, OAuth2 clients). Keep authentication and transport behind an interface so this can be added; do not build it now.

### 5.4 HTTP and multiple users

Spec facts: authorization is optional overall; stdio servers should take credentials from the environment; a server that supports HTTP authorization MUST publish Protected Resource Metadata, MUST check token audience, and MUST NOT accept or pass through other tokens [M5]. The protocol has no sessions since 2026-07-28 [M6].

Accepting a Moodle token as the MCP bearer token is therefore not allowed. Phased plan:

1. **stdio, one user.** Default and first release.
2. **HTTP, one identity.** Loopback bind, or a static bearer token when bound elsewhere. Refuse to start on a non-loopback address without authentication. State clearly that all callers act as one Moodle user.
3. **HTTP, many users.** We act only as a resource server for an external identity provider, and map verified `(issuer, subject)` to that user's own Moodle token from an operator-supplied store. Never fall back to a shared admin token: that is the confused deputy. Build this only when someone needs it.

Never build an authorization server or OAuth proxy; the per-client consent requirements are extensive [M7]. Cache keys must include site and identity, and per-user lists use `cacheScope: "private"`.

### 5.5 Personal data of minors

- Moodle sites may hold records of children; the software has age-of-consent settings (`public/admin/settings/users.php:306-337`).
- Default to data minimisation: named tools omit email, phone, address, ID number and IP unless requested and allowed by config.
- Logs hold no result bodies. No telemetry leaves the server.
- Document that results go to the operator's chosen model provider, and that the school needs its own legal basis for that. This is not legal advice.
- A pseudonymisation mode is attractive but easy to get wrong in free text. Do not promise it in v1.

### 5.6 Audit log

One JSON line per tool call to stderr or a chosen file: time, request id, site alias, identity, tool, Moodle functions, read or write, object ids, outcome, duration. No arguments by default for reads; for writes, log argument names and ids, not text or grades. It complements Moodle's own event log, which cannot tell an agent from a person.

## 6. Configuration and observability

Precedence, highest first: CLI flags, environment, config file, defaults. One file, found by `--config`, then `MOODLE_MCP_CONFIG`, then the user config directory. Do not read a config file from the working directory: a cloned repository could then redirect a token.

```json
{
  "$schema": "https://example.org/config.schema.json",
  "defaultSite": "school",
  "sites": {
    "school": {
      "url": "https://moodle.example.org",
      "token": { "env": "SCHOOL_MOODLE_TOKEN" },
      "profile": "teacher-read"
    }
  },
  "profiles": {
    "teacher-read": {
      "toolsets": ["courses", "assignments", "grades"],
      "access": "read",
      "deny": ["core_user_*"]
    }
  }
}
```

- **Quick start needs no file:** `MOODLE_URL` and `MOODLE_TOKEN` create a site called `default`.
- **Profiles** are named policy bundles: toolsets, access level, allow and deny lists. Deny always wins. No inheritance between profiles.
- **Secrets** are references: `{ "env": "NAME" }` or `{ "file": "/run/secrets/x" }`. A literal token is an error that explains the alternative. Warn if a secret file is readable by others. No keychain dependency and no command execution in v1.
- **Multiple sites:** when more than one is configured, tools gain a required `site` enum. Never guess between sites for writes.
- **Validation:** strict objects, all errors at once, each with path, received value (redacted), expected value, source and nearest valid key. Example: `sites.school.acess: unknown key (config.json). Did you mean "access"?`
- Commands: `config check` prints the resolved configuration with the source of each value; `doctor` contacts the site and reports version, user, allowed functions and upload/download permission.

**Observability:** stdout belongs to the protocol on stdio, so logs go to stderr as JSON lines from a logger of about 50 lines. MCP's Logging feature is deprecated, with stderr or OpenTelemetry as the replacement [M8]. The SDK already depends on `@opentelemetry/api`, so wrap tool calls and Moodle requests in spans; operators who want export add an OpenTelemetry SDK. Offer `/healthz` over HTTP. Do not build a metrics endpoint.

## 7. Licensing and name

Not legal advice; have counsel confirm before a commercial release.

- Moodle is GPL-3.0-or-later (`composer.json:3`). GPLv3 says output is covered "only if the output, given its content, constitutes a covered work" (`COPYING.txt:159-161`).
- A separate program that calls Moodle over HTTP is generally treated as a separate work. The FSF FAQ page returned HTTP 429 here, so that reading is UNVERIFIED against its text.
- Function names, parameter names and types are close to facts. **Description strings are authored text.** Copying hundreds into a shipped file is the real risk, whether read from source or from a running site.

Options: (A) license the project GPL-3.0-or-later and ship descriptions freely with attribution; (B) stay MIT or Apache-2.0, ship only names, types and our own descriptions, and read Moodle's text at run time from the user's site. **Recommend A** for simplicity: running a GPL server beside an MCP client puts no obligation on the client. Choose B if adoption inside proprietary products matters. This is the user's decision and should be made before metadata is committed, because switching from A later is difficult.

**Decided 2026-12-23: option B, with Apache-2.0.** The shipped catalogue takes names, types, defaults and structure from Moodle and all of its texts from `catalog/descriptions`, which we write ourselves. The companion plugin and the PHP scripts in `docker/` stay GPL-3.0-or-later. The recommendation above is kept as a record.

SDK licence: Apache-2.0, compatible with GPLv3.

**Name.** Moodle's trademark policy lists "You can't use 'Moodle' in the name of your software" among uses generally prohibited without permission, while allowing descriptions of software that integrates with Moodle (`TRADEMARK.txt`). `moodle-mcp` is fine as a working folder but should not be the published name without permission. The npm name `moodle-mcp` is also already taken (0.2.0).

**The premise that no Moodle MCP exists is wrong.** An npm search returned about 20 packages, the MCP Registry lists several, and the Moodle plugin directory has `webservice_mcp`, which exposes external functions as MCP tools [W1] (seen in search results; the page itself blocked access). Many look like student or read-only tools. Our case must rest on coverage, policy, configurability and testing. I did not review their code.

## 8. Seed data plan

**Method: one idempotent PHP CLI script** using Moodle's own generators, run inside the web container.

- Obtain the generator as core does: `\core\test\phpunit\phpunit_util::get_data_generator()` (`public/admin/tool/generator/classes/course_backend.php:220`).
- All 23 modules in `public/mod` have `tests/generator/lib.php`.
- Do not use the Gherkin runner (`public/admin/tool/generator/cli/runtestscenario.php`): it needs Behat classes from composer dev packages, which this checkout's `vendor` lacks, and it only accepts data-generator steps.
- Do not use `maketestcourse.php`: it makes volume, not known states.
- Create tokens with `\core_external\util::generate_token()`, which returns the token string (`public/lib/external/classes/util.php:183-250`).
- Fixed idnumbers prefixed `mcpt_`, fixed random seed, a version marker in config. Rerun is a no-op; a version change means recreate the database.
- Output a gitignored JSON manifest mapping idnumbers to ids and roles to tokens. Tests read ids only from it.

**Users** (all `@example.com`, obviously fictional):

| User | Role | Purpose |
|---|---|---|
| `mcpt_admin` | site admin | setup and admin functions |
| `mcpt_manager` | manager | category-level rights |
| `mcpt_creator` | course creator | create and delete courses |
| `mcpt_teacher1`, `mcpt_teacher2` | editing teacher in C1 / C2 | grading, cross-course denial |
| `mcpt_assistant` | non-editing teacher in C1 | can grade, cannot edit |
| `mcpt_student1`..`6` | students | varied states |
| `mcpt_parent` | custom role in a student's user context | mentor access |
| `mcpt_suspended`, `mcpt_noenrol` | suspended / not enrolled | error paths |

Services: `mcpt_full` (all functions, files on), `mcpt_read` (reviewed reads), `mcpt_minimal` (site info only), plus one expired token.

**Courses:** C1 has every module type in topic sections, two groups, one grouping and completion on. C2 has separate groups and a different teacher. C3 is hidden. C4 is empty with dates in the past. C5 has 60 students and 120 forum discussions for paging. Two nested categories.

| Module | Contents |
|---|---|
| assign | online text; file; group; states: none, draft, submitted, graded, late, extension, feedback |
| quiz | five question types; finished, in-progress and needs-grading attempts; one user override |
| forum | general, single, Q&A; nested replies; attachment; private reply |
| lesson, scorm, h5pactivity | one completed and one partial attempt |
| workshop | submission phase and assessment phase |
| wiki, glossary, data, book | two or more entries, chapters or pages |
| choice, feedback | open with responses; feedback anonymous and named |
| resource, folder, url, page, label, imscp | text, PDF, image; Unicode filename; zero-byte file |
| lti, bigbluebuttonbn | configured, no external service; exclude live calls |
| qbank, subsection | a shared question; one nested activity |

Also: manual and calculated grade items, a hidden grade, a scale; calendar events; messages; a badge; a cohort; a competency framework; tags; notes.

**Hostile content:** a post and a submission with instruction-like text; a filename with `../`, quotes and right-to-left marks; script tags in a name; a 200 KB post; emoji; multilang markup.

Workshop, wiki and quiz-attempt states need the module generators directly (`create_assessment`, `create_page`, `create_attempt`). Grade through module APIs so the gradebook updates. How the h5p and SCORM generators behave outside PHPUnit is UNVERIFIED.

## 9. What not to build

Monorepo; plugin system; dependency-injection framework; dual CommonJS; bundling; OAuth server or proxy; browser-session login; keychain; result database; webhooks; web UI; metrics endpoint; generic HTTP proxy tool; YAML and TOML config; support for deprecated Roots, Sampling, Logging or HTTP+SSE; one hand-written file per Moodle function.

For older clients, the SDK's `createMcpHandler` serves 2025-era traffic statelessly by default (`legacy: 'stateless'`). Keep that default; write no compatibility code.

## 10. Ten-year risks

- **MCP changes fast.** The July 2026 revision removed sessions and the handshake. Keep SDK types in one adapter; core code must not import the SDK. Deprecated features have at least twelve months before removal [M8].
- **Moodle's REST endpoint may give way to the routed API.** Isolate transport and auth.
- **Tool count.** 761 functions cannot be 761 always-on tools. The architecture must decide how discovery works.
- **Bus factor.** Few dependencies, architecture notes, a drift job that opens an issue.

## 11. Open questions

1. Published name, and the copyright holder's name? (The licence is decided, see section 7.)
2. Does POST download work on a live site behind Apache and nginx?
3. Which conformance scenarios pass without fixture tools?
4. Is multi-user HTTP needed in the first year?
5. Is Moodle 4.5 LTS support required (until 2027-10-04)?

## Sources

- [N1] https://raw.githubusercontent.com/nodejs/Release/main/schedule.json
- [N2] https://nodejs.org/docs/latest-v26.x/api/typescript.md
- [N3] https://raw.githubusercontent.com/npm/cli/latest/CHANGELOG.md (12.0.0, 2026-07-08)
- [N4] https://nodejs.org/docs/latest-v26.x/api/test.md
- [N5] https://docs.npmjs.com/cli/v12/using-npm/config
- [N6] https://docs.npmjs.com/trusted-publishers
- [N7] https://nodejs.org/docs/latest-v26.x/api/permissions.md
- [P1] https://pnpm.io/supply-chain-security
- [T1] https://devblogs.microsoft.com/typescript/announcing-typescript-7-1/
- [T2] https://github.com/typescript-eslint/typescript-eslint/issues/12518
- [B1] https://biomejs.dev/linter/rules/no-floating-promises/
- [E1] https://endoflife.date/api/moodle.json (secondary source; moodle.org blocked access)
- [M1] https://github.com/modelcontextprotocol/typescript-sdk/blob/main/VERSIONING.md
- [M2] https://modelcontextprotocol.io/registry/quickstart
- [M3] https://modelcontextprotocol.io/specification/2026-07-28/server/tools
- [M4] https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http
- [M5] https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization
- [M6] https://modelcontextprotocol.io/specification/2026-07-28/changelog
- [M7] https://modelcontextprotocol.io/specification/latest/basic/security_best_practices
- [M8] https://modelcontextprotocol.io/specification/2026-07-28/deprecated
- [W1] https://moodle.org/plugins/webservice_mcp
- SDK, conformance and Inspector claims without a link come from the unpacked npm packages listed in 2.1.
