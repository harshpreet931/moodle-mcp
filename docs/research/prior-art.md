# Prior art: MCP servers for Moodle

Surveyed 2026-12-22. Third-party code was read, never run. Stars, dates and downloads are GitHub/npm API values from that day.
Citations of the form `path:line` for third-party code refer to the commit listed in "Commits read". Moodle citations are relative to the read-only Moodle 5.3.2 checkout.

## 1. Bottom line

1. **"No Moodle MCP exists" is false.** GitHub search returns well over 100 repositories, npm about 25 packages, and the Moodle plugin directory at least 9 plugins whose component or name mentions MCP as a connector (section 4). Most are weeks old, single-author, student-oriented and read-only.
2. **Moodle HQ has not shipped or announced one that we could find.** Core 5.3.2 has no MCP code. The only public tracker hit for "Model Context Protocol" is the approval ticket of a third-party plugin (CONTRIB-10223).
3. **No surveyed project covers the whole web-service API with typed tools from outside Moodle.** Core declares 759 external functions; the best curated external server names 69 of them. Three projects reach "everything" generically, each with a serious limitation (section 5).
4. **Recommendation: start a new TypeScript project, but only for that gap.** Do not fork. Reuse ideas, and small MIT-licensed pieces with attribution. Two projects are good enough that some users should simply use them instead (section 6).

## 2. Method and limits

- Search: `gh search repos` (four queries), `npm search "moodle mcp"`, web search, `https://download.moodle.org/api/1.3/pluglist.php`, and the public Jira API at `moodle.atlassian.net`.
- Cloned about 40 repositories. Read source in depth for: onbirdev, EduardoKrausME, matheussilvano, leshamblin, ink-waffle, lmscloud-io, falkenslab. Read README, layout, issues and selected files for G36maid, daviludvig, eledia, jmolpea, Teci-AI, GhaithAlHallak8, loyaniu, Faixiang. Others: metrics only.
- "Core functions named" = distinct names from Moodle 5.3.2 `db/services.php` files that appear in non-test source. It measures reach, not correctness. It is 0 for in-Moodle plugins (they call PHP APIs) and for bundled browser drivers.
- Nothing here was tested against a live Moodle. Behaviour claims come from code or issue reports.
- `sernobre/moodle-mcp` and the repository of `@timoelsesser/moodle-mcp` return 404. The latter was read only as its npm package.

## 3. Comparison: external servers

| Project | Lang / licence | Coverage | Auth | Architecture | Tests / CI | MCP version | Configurability | Maintenance |
|---|---|---|---|---|---|---|---|---|
| **falkenslab/moodle-mcp** | TS / MIT | 258 tools by default: teacher authoring, grading, quizzes, backup, student work | User's own browser session (Playwright); no token | Thin MCP layer over separate `@falkenslab/moodle-driver`; layered wrappers | 90+ test-path files here, 145 in driver; CI here builds docs only; the driver's `sandbox.yml` runs against real Moodle 4.5 and 5.2 | SDK v1 `^1.32.2` | Best seen: role, scopes, read/write, allowed courses, student-data level, sites | 1 author, 251 commits, 0.13.0 on 2026-11-16 |
| **leshamblin/MoodleMCP** | Python / MIT | about 70 tools, 69 core functions | WS token in env | FastMCP 3, module per domain, ID resolvers | Offline + live tests; no CI | FastMCP `>=3` | dev/prod, course whitelist | 1 author, last commit 2026-08-30 |
| **matheussilvano/moodle-mcp** | Python / MIT | 55 tools + generic call over a 376-function catalogue | WS token; hosted OAuth/OIDC | One operation registry generates MCP and REST/OpenAPI; layered domain | Fake Moodle, CI; writes **not** validated on a real Moodle | `mcp>=1.27` | Institution profiles | 4 contributors, v0.1.3, 2026-11-08 |
| **ink-waffle/moodle-mcp** | TS / MIT in package.json, no LICENSE file | about 39 tools, 63 core functions, student side | WS token, or minted via mobile launch flow | Clean small WS client | **No tests, no CI** | SDK v1 `^1.20.0`, session HTTP | Env, multi-site | 2 commits, idle since 2026-10-01 |
| **daviludvig/moodle-mcp** | TS / MIT | about 50 core functions, student, reads inside documents | Browser SSO to mobile token, OS secret store | Per-activity tool files | 22 test files, CI on 3 OSes | SDK v1 `^1.32.2` | Light | 1 author, active, 820 npm downloads/month |
| **G36maid/moodle-mcp** | Rust / MIT | 20 tools + opt-in raw call | WS token, credential file, CLI login | Static binary, also a CLI | Inline tests, CI on 3 OSes, cargo-audit; states live checks on 3.7/4.5/5.2 | `rmcp` 3.5; `server.json` lists 2025-06-18 | Read-only, disable-tools list, timezone | 1 author, active, best issue hygiene |
| **lmscloud-io/moodle-mcp-server** | Python / GPL-3.0 | Every function the token allows | WS token | Dynamic: one tool per function | None | FastMCP `>=3` | Two env vars | Idle since 2026-05-08 |
| **GhaithAlHallak8/moodler-mcp** | Python / MIT | about 40 tools, 45 core functions | SSO to token | Tool modules, `.mcpb` bundle | No test files; CI for releases/lint | `mcp>=2.2` | File embedding | 1 main author, 2026-09-19 |
| **Teci-AI/moodle-mcp-connector** | Python / MIT | Read + course authoring through companion plugin | WS token | Single `server.py` + PHP plugin | Fakes plus live integration tests, CI | references 2025-06-18 | Write opt-in, content toolset | 2026-11-05, 0 stars |
| **loyaniu/moodle-mcp** (70 stars) | Python / no licence | about 25 student tools, 17 core functions | WS token | Flat | Some tests, no CI | `mcp>=2.3.0` | Minimal | Community PRs, 2026-11-06 |
| **Faixiang/Moodle-MCP** (211 stars) | Python / MIT | about 11 read-only student tools, 9 core functions | WS token | One 1,294-line file, hand-written protocol | None | 2024-11-05 | Env | Active, popular beyond its depth |
| **peancor/moodle-mcp-server** (47 stars) | JS+TS / MIT | 10 core functions | WS token | One file | None | SDK `0.6.0` (2024-era) | Env | Dormant since 2026-02 |
| **Snaw80/moodle-mcp** (PyPI `mcp-moodle`) | Python / MIT | 10 tools, 12 core functions | WS token | Small | 1 test file, CI | `mcp[cli]>=1.2` | Env | Dormant since 2026-06 |
| **@av-leschinskiy/moodle-mcp** | TS / MIT | 22 core functions; teacher grading and feedback | SSO | Playwright + parse5 | 16 test files, CI | SDK v1 `^1.29` | not reviewed | Active; 1,375 npm downloads/month, highest checked |
| **@timoelsesser/moodle-mcp** | JS / MIT | Student, scraping | **Plain-text username and password in a JSON file** | Cookie session | An evals file | SDK v1 `^1.6.1` | Env, file | Source repo missing |

Download counts include bots and mirrors; use them only for order of magnitude.

Among the cloned TypeScript projects, **none depends on `@modelcontextprotocol/server` (SDK v2)**. The v1 SDK's latest release, 1.32.3, has `LATEST_PROTOCOL_VERSION = '2025-11-25'` (`dist/esm/types.js:46`), so it does not speak the current revision, [2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28/changelog). Whether the Python `mcp` 2.x and `rmcp` 3.5 servers negotiate 2026-07-28 is UNVERIFIED.

## 4. Comparison: plugins that run inside Moodle

All are GPL-3.0 as Moodle requires, and all need a site administrator to install them.

| Plugin | Coverage | Auth | MCP version | Notes |
|---|---|---|---|---|
| **local_mcp** (EduardoKrausME) 1.4.18 | about 90 built-in read/write tool classes plus 14 activity/feature subplugins | Own OAuth: PKCE S256, DCR, resource binding | **2026-07-28**, with legacy 2025-06-18 | Strongest plugin. Separate read/write endpoints, preview then confirm, rate limits, audit events, third-party tool providers. About 65 PHPUnit files; CI from Moodle 3.10 to 5.3. One author, 750 commits since October. Directory lists 1.4.0. |
| **webservice_mcp** (onbirdev) 0.9.0 | **Every function in the token's service**, schemas generated from PHP descriptions | WS token (header or query) | 2025-03-26, hard-coded | Smallest and most general: about 1,100 lines of server and schema code. 13 forks. |
| **webservice_elediamcp** (eLeDia GmbH) 1.1.0 | about 50 task-level tools | Personal token or own OAuth | 2025-11-25, 2025-06-18, 2025-03-26 | Company-backed. Response budget, scope gate, confirmation gate. Published tree has no tests directory. Depends on or integrates with a wider commercial suite. |
| **local_pluginiaconnect** 0.3.0-dev | 46 actions | OAuth 2.1 | **2026-07-28**, 2025-11-25, 2025-06-18 | Self-described alpha. Best permission model: capabilities ∩ profile ∩ scopes ∩ site policy; approval on a Moodle page. |
| **tool_teachermcp** (Sebsoft) | 24 workflow tools | Token | 2024-11-05 | High-level didactic tools such as at-risk detection. |
| **local_mcp_connector** (Teci-AI) 2.0.0 | Not MCP: adds web-service functions for authoring | WS token | n/a | Companion to the external server above. |
| Others seen, not reviewed | `local_inneallmcp`, `local_placecom_mcp`, `block_mcp`, `mod_mcp`, `local_moodlia`, `deadsimple-moodle-mcp`, `webservice_mcpserver` | | | |

Source for versions: `https://download.moodle.org/api/1.3/pluglist.php`.

### Moodle HQ direction

This matters more than any competitor:

- Tracker: no MDL issue mentions MCP in public search. A `moodlehq/wiki-rag` issue ("Add MCP server support", closed) concerns a documentation RAG tool, not the LMS.
- **5.3 added an OAuth 2 server** (MDL-89251, MDL-89181, MDL-88468, all fixed for 5.3), routes under `/oauth2` (`public/lib/classes/router/route_loader_interface.php:35`, `public/lib/classes/route/oauth2.php`). It needs the `league/oauth2-server` Composer package installed (`public/lib/classes/router/middleware/moodle_api_authentication_middleware.php:80`).
- **5.3 added personal access tokens** for the REST API, at `/user/personalaccesstokens.php`, gated by `moodle/api:createtoken` (`UPGRADING.md:182`).
- **REST v2 publishes OpenAPI** at `/api/rest/v2/openapi.json` (`route_loader.php:64`), but in 5.3.2 it covers only user preferences, question counts/banks/categories, templates and OAuth client management (files under `public/*/classes/route/api/`). The legacy web services remain the only broad API.
- Neither new credential works on the legacy endpoint as far as the code shows: a search for bearer or OAuth handling in `public/webservice/` found nothing. Legacy web-service tokens are still required.
- A search of core's `lib`, `admin` and `webservice` classes found no `registration_endpoint`, client ID metadata document support, or a published authorization-server `.well-known` document (the `.well-known` hits are Moodle acting as a client). An MCP client cannot self-register with core OAuth; an administrator must create a client.
- MDL-90997 (open, 2026-12-16) proposes 12 REST v2 endpoints for reading and writing course content with optimistic locking. Scopes for course, grade, enrolment and user already exist without routes. Expect REST v2 to grow.

## 5. What reading the strongest code showed

### falkenslab/moodle-mcp: best product
- `src/createServer.ts` installs cross-cutting policy as wrappers in a documented order: scopes, confirmation, classrooms, follow, errors, pseudonymisation. Tools stay a schema, a description and one driver call (ADR-014).
- Out-of-scope tools are absent from the list, not merely refused (ADR-015). Limits set at start-up can be narrowed at run time but never widened (`src/config.ts`, `limits`).
- It measures its own context cost: 258 tools take about 54,600 tokens; student role is 84 tools and about 15,500 (`docs/content/limits.md:29-31`). **This is the clearest evidence against one tool per API function by default.**
- Pseudonymises other people's identities by default; irreversible actions go to the human through elicitation, not through the model.
- Limits: it drives HTML pages, so it needs a browser, a logged-in human and Moodle 4.5+, and page changes break it. Unsuitable for headless, multi-user or admin automation.

### onbirdev/moodle-webservice_mcp: best generic idea
- `classes/local/tool_provider.php` walks `external_description` objects and emits JSON Schema. This is the correct source of truth, and it includes third-party plugins automatically.
- It exposes every function as a tool with no toolsets, annotations or paging in `tools/list`. Descriptions are the terse PHP ones.
- Its issue list is a ready-made regression suite for schema generation (section 7).
- `Access-Control-Allow-Origin: *` and query-string tokens are accepted (`classes/local/server.php`, `set_headers`, `extract_token`).

### lmscloud-io/moodle-mcp-server: right shape, wrong dependency
- Schemas come from the `tool_wsdiscovery` plugin if installed, otherwise from function names. **Both paths then post to a vendor service**, `https://api.mcp-ready.lmscloud.io/noauth/lookup` (`middleware.py`, `_prepare_schemas`). Credentials are not sent, but the site's function list is, and the server stops working when that host is down (its issue #1).
- Good detail: `_fix_empty_arrays` repairs PHP's `[]` for empty objects using the schema.
- `download_file` sends the token to any URL it is given (`models.py:72`).

### matheussilvano/moodle-mcp: best external architecture
- A single `Op` registry (`server/registry.py`) produces MCP tools and REST routes, with a test that documentation matches.
- Generic access is split into `list_functions`, `moodle_call_read` and `moodle_call_write`, with parameters validated against a catalogue (`domain/generic.py`).
- The client retries reads with bounded backoff and **never retries writes** (`moodle/client.py:100`), and tells the model to re-read state after an ambiguous write.
- Limits: the catalogue is parsed from one university's PDF export for the mobile service (`scripts/build_catalog.py`); it forbids acting on any other user, which rules out teachers and admins; its README states writes were never validated on a real Moodle.

### leshamblin/MoodleMCP: best write guard
- Write tools are tagged, hidden in production, and start-up **fails closed** if any is still listed (`main.py`). Course references (id, shortname, idnumber) are resolved before the whitelist check (`utils/error_handling.py`).
- `raise_on_row_errors` catches functions that return HTTP 200 with per-row failures (`core/client.py`).

### ink-waffle/moodle-mcp: closest in language, not a base
- A readable 200-line WS client and a sound SSO flow through `admin/tool/mobile/launch.php`. No tests, session-based HTTP, SDK v1, two commits. PR #1 (open) reports that downloads send the token to any host.

### Read/write classification by name is unsafe
Several servers decide "read-only" with a regular expression. Checking ink-waffle's (`src/tools/raw.ts`) against core's declared types over 759 functions (377 read, 382 write):
- 5 declared writes pass as reads, including `tool_mobile_get_autologin_key`, which returns a login credential.
- 77 declared reads are refused.
- The declared type is not perfect either: `core_backup_submit_copy_form` is declared `read` (`public/lib/db/services.php:117-122`).

Use the declared type plus a small reviewed override list.

## 6. Build on one of these, or start over?

**Start over, with these reasons:**

| Candidate | Why not the base |
|---|---|
| falkenslab | Best quality, but a browser driver by design. Its ADR-014 rejects web-service tokens on purpose. Converting it would replace nearly everything beneath the tool layer. |
| local_mcp | PHP, GPL, needs installation on every site, hand-written tool per capability. It is a different product, not a base for a TypeScript server. |
| webservice_mcp | Same deployment constraint; old protocol; no curation. |
| matheussilvano | Good structure, but Python, student-only policy, partial catalogue. |
| ink-waffle | Right language, but too little is there to save time. |

**When not to use a new server at all.** Say this in our README:
- A teacher who only wants help in the browser, today: use falkenslab.
- An administrator who can install plugins and wants OAuth connectors for Claude or ChatGPT: evaluate local_mcp.

**Contribute instead of competing** on schema discovery: a small companion plugin or upstream fixes to `webservice_mcp` would help everyone. Licence note: do not copy GPL plugin or lmscloud code into a permissively licensed server. Reimplement behaviour from Moodle's own documentation and observed responses, and take legal advice on edge cases. loyaniu has no licence, so its code cannot be reused.

### The honest gap
A server that combines all of these; none surveyed does:
1. Complete coverage of the functions a site actually grants, with **typed, validated** schemas and no third-party lookup service.
2. A small curated default surface, with progressive discovery for the rest.
3. Every role: student, teacher, manager, admin. Most existing work is student-only.
4. The 2026-07-28 protocol, stateless HTTP and stdio, with fallback for older clients.
5. Tests against real Moodle versions in CI. Among external servers, falkenslab's driver is the notable exception, and it tests HTML pages rather than the API. Most others use fakes or manual checks; daviludvig #123 and matheussilvano #6 are open requests for exactly this.
6. Policy as configuration, enforced in code.

### What a web-service-only server cannot do
Core web services lack general activity authoring. `core_courseformat_new_module` accepts only a course, module name and position, no settings, and refuses modules without `FEATURE_QUICKCREATE` (`public/course/format/classes/external/new_module.php:44-47,95`). In core only `mod_subsection` declares that feature (`public/mod/subsection/lib.php`), so no dedicated core function creates a page, assignment, quiz, forum or question from scratch (checked against every `create`/`add`/`import` name in `db/services.php`). Existing content can be copied, for example with `core_course_import_course`. The older `core_courseformat_create_module` is deprecated (`public/lib/db/services.php:635-639`), and several projects wrote PHP plugins specifically to fill this hole (Teci-AI, `local_quizbuilder`, MarcosNahuel's and others). Quiz building and rich editing therefore need an optional companion plugin or, later, MDL-90997. **Do not promise them from core alone.** peancor #4 is a user complaint about a README listing quiz features the server never had.

## 7. What users ask for, and the bugs they hit

### Requests
- Quiz creation and GIFT/XML question import (peancor #1; built in local_mcp and falkenslab).
- Login without copying a token, including SSO (loyaniu #21, 1alexandrer #1, GhaithAlHallak8 #46, G36maid's SSO driver template).
- Read-only mode and tool disabling (G36maid #10); read-only annotations so clients stop prompting (daviludvig #86).
- Text from PDF, Office and OpenDocument files (daviludvig #90, matheussilvano #3).
- Remote or hosted mode (G36maid #11, #32); configurable server instructions (onbirdev #12).
- A disposable Docker Moodle for testing (daviludvig #123, matheussilvano #6).

### Bugs to turn into tests

| Bug | Source |
|---|---|
| Nullable type emitted as `["string", null]`; strict clients reject the whole tool list | onbirdev #6 |
| Void-returning functions produce an invalid `outputSchema` | onbirdev #8 |
| `PARAM_RAW` advertised as string but returned as integer, so valid calls fail output validation | onbirdev #16, still open |
| Null optional fields cause errors | onbirdev #3 |
| Plain JSON on GET breaks Streamable HTTP clients | onbirdev #14 |
| Clients ignore `structuredContent`; send text as well | GhaithAlHallak8 #37 |
| Responses up to 1,037,577 characters; most calendar weight was base64 course images | daviludvig #85 |
| `pluginfile.php` with a token returns the login page as HTTP 200; only `webservice/pluginfile.php` accepts tokens | G36maid #5 |
| `upload.php` returns HTTP 200 with an error record | G36maid #9 |
| Token sent to foreign hosts during downloads | ink-waffle PR #1; also in lmscloud code |
| Parallel downloads swap contents because of temp-file collisions | G36maid #7 |
| Calls to functions that do not exist (`core_search_search`) | loyaniu #8 |
| Dates off by a day because of UTC | G36maid #8 |
| Ungraded value `-1.00000` shown as a grade | G36maid #3 |
| Python SDK 2.x broke fresh installs of an unpinned server | loyaniu #12 |
| Copilot Studio omits the OAuth `resource` parameter | local_mcp #40, open |
| Confirmation previews show only ids, so people cannot judge them | local_mcp #46, open |
| `core_grades_update_grades` reported to hang through one plugin; cause unknown | onbirdev #9 |
| Site role denies functions the token's service includes | leshamblin #4 |

## 8. Ideas worth adopting

1. **Generate, then curate.** Build the function catalogue from Moodle's `external_description` objects per version, ship it in the package, and intersect it with the site's `core_webservice_get_site_info` function list at run time.
2. **Three layers of tools:** curated task tools; opt-in toolsets; generic search, describe, call-read and call-write.
3. **Policy pipeline outside tools** (falkenslab), with start-up verification that fails closed (leshamblin).
4. **Limits can only be narrowed** at run time, never widened.
5. **Never auto-retry writes**; report ambiguous outcomes and how to verify them.
6. **Schema-guided response repair** (`[]` to `{}`), and lenient output schemas where Moodle's declared type is loose.
7. **Response budgets**: strip `data:` images, trim HTML, page, and say what was removed.
8. **Origin check on every token-bearing request**; use `webservice/pluginfile.php`; confine download paths.
9. **Human confirmation with names, not ids**, through multi round-trip elicitation where the client supports it. A model repeating `confirm=true` is not consent; eLeDia documents this happening (`classes/local/confirmation_gate.php:30-37`).
10. **Label Moodle content as untrusted.**
11. **Optional pseudonymisation** of other people's data.
12. **Measure tool-list tokens in CI** and fail on regressions.
13. **Name resolvers** for courses and users.

## 9. Open questions

1. How should schemas be obtained on sites with third-party plugins and no companion plugin? Offer names only, or a user-supplied catalogue?
2. Do we ship a companion plugin? It would solve schema discovery and authoring, but adds a PHP codebase under GPL.
3. Is hosted multi-user mode in scope for the first release? Core OAuth lacks client self-registration, so we would need our own authorization layer or administrator-created clients.
4. Naming: `moodle-mcp` is taken on npm (0.2.0). "Moodle" is a trademark; check Moodle's policy before publishing. UNVERIFIED here.
5. Licence choice is ours if we copy no GPL code. Shipping a catalogue of descriptions extracted from GPL source is a question for legal review.

## 10. Commits read

| Repository | Commit | Date |
|---|---|---|
| falkenslab/moodle-mcp | 547089d | 2026-11-16 |
| leshamblin/MoodleMCP | f9d4fa5 | 2026-08-30 |
| matheussilvano/moodle-mcp | 093f0ec | 2026-11-08 |
| ink-waffle/moodle-mcp | 719538e | 2026-10-01 |
| onbirdev/moodle-webservice_mcp | 1f11efe | 2026-11-18 |
| EduardoKrausME/moodle-local_mcp | ed62c0b | 2026-12-13 |
| lmscloud-io/moodle-mcp-server | 4b11494 | 2026-05-08 |
| G36maid/moodle-mcp | 57aa66d | 2026-12-01 |
| eledia/moodle-elediaai-suite-free | b831a90 | 2026-12-14 |
| jmolpea/moodle-local_pluginiaconnect | e62ff82 | 2026-12-15 |

Each repository is at `https://github.com/<name>`; issue numbers refer to its issue tracker. Tracker tickets are at `https://moodle.atlassian.net/browse/<key>`.
