# Tool surface: exposing 750+ Moodle functions to LLM agents

Research date: 2026-12-22. Moodle paths are relative to the Moodle web root (`public/`), version 5.3.2.
Repo citations are `owner/repo@commit path:line`, read from shallow clones; no third-party server was run.
"Recommendation" marks our judgement, "UNVERIFIED" marks anything not confirmed. Several web pages were read
through a summarising fetcher (marked [f]): re-read them before quoting them verbatim.

Commits: github-mcp-server@bc548e3, cloudflare/mcp@d254d8b, sentry-mcp@c54fe71, atlassian-mcp-server@1b4f2d5,
kubernetes-mcp-server@7a6cf41, mcp-grafana@bcf087c, mcp-atlassian@5828ae3, modelcontextprotocol@fb2bcf7.

## 1. Bottom line

1. Ship a **hybrid**: a small set of curated, task-shaped tools, plus a gateway of one finder and three
   risk-split callers that reaches every other function.
2. Make the surface a **startup setting, never a runtime mutation**. The current MCP spec forbids tool lists
   that change as a side effect of a call.
3. Offer three surface modes from one catalogue: `hybrid` (default), `curated` (no gateway), `full` (one tool per
   function). Clients and directories disagree, so one fixed shape cannot satisfy all of them.
4. Use one cumulative access level: `read` (default), `write`, `destructive`. Enforce it in the dispatcher,
   not only by hiding tools.
5. Classify risk from **our own reviewed table**. Moodle's `type` field is wrong for some functions, and some
   functions change risk with their arguments.
6. Tool search is now native in the main coding clients. The gateway is a compatibility layer that may be retired;
   keep it a thin adapter over the catalogue.

## 2. The size of the problem

Static parse of the `$functions` arrays in all 67 `db/services.php` files:

| Measure | Value |
| --- | --- |
| Functions declared | 759 (another parser may differ by a few) |
| `type` read / write | 378 / 381 |
| In the official mobile service | 429; the other 330 need a custom service |
| Names containing delete, remove, unenrol, purge or reset | 68 |
| Write-typed `*_view_*` functions (log an event or mark viewed) | 39 |
| Average description length | 45 characters |
| Names + descriptions, no schemas | 58,326 characters, about 15k tokens at 4 chars/token |
| Names alone | 24,205 characters, about 6k tokens |
| Longest name | 78 characters; 2 names exceed 64 |

Schemas dominate the real cost. GitHub's 166 tool snapshots average 3,019 characters each and Sentry's 89
definitions total 391,795 characters (measured from the clones). At GitHub's average, 759 Moodle tools would be about
2.3M characters, or roughly 570k tokens. That is an extrapolation, not a measurement: measure it from the
extracted catalogue.

Moodle's descriptions are too thin for search. Example: `core_course_get_contents` is "Get course contents"
(`lib/db/services.php:556`). Our catalogue needs added keywords and synonyms.

## 3. What the MCP project says now

**Current spec is 2026-07-28**, and it changes this design:

- `tools/list` "MUST NOT vary per-connection or as a side effect of other requests"; it MAY vary by the
  authorization presented (`docs/specification/2026-07-28/server/tools.mdx`, Capabilities).
  An `enable_toolset` tool is therefore non-conformant.
- The protocol is stateless: no `initialize` handshake and no session id (`changelog.mdx`, Major 1-2). State
  between calls must be an explicit handle passed as an argument.
- Tools SHOULD be returned in a deterministic order (Minor 3). `ttlMs` and `cacheScope` are required on
  list results (Minor 5). Recommendation: `private` whenever the list was filtered by a user's token.
- Confirmation uses Multi Round-Trip Requests: the server returns `resultType: "input_required"` and the client
  retries (Major 7). `requestState` MUST be treated as attacker-controlled and integrity-protected if it
  affects authorization or business logic, and elicitation MUST NOT be sent to a client that did not
  declare it (`basic/patterns/mrtr.mdx:232,246`).
- Input-validation and API failures belong in the result with `isError: true` so the model can correct itself;
  unknown tools are protocol errors (`server/tools.mdx`, Error Handling).
- Annotation defaults are pessimistic: `readOnlyHint` false, `destructiveHint` true, `idempotentHint` false,
  `openWorldHint` true (`schema/2026-07-28/schema.ts:1916-1958`). They are hints, not enforcement
  (`blog/content/posts/2026-03-16-tool-annotations.md`).
- The official client guide recommends catalogue, inspect, execute layers with several detail levels, and
  notes a stable `call_tool({name,args})` keeps the prompt cache intact
  (`docs/docs/2026-07-28/develop/clients/client-best-practices.mdx`). It places discovery in the **client**.
- Skills over MCP (`io.modelcontextprotocol/skills`) is Final. The community matrix lists Claude web, Claude Code
  and VS Code Copilot as supporting it (`docs/extensions/client-matrix.mdx`).

## 4. What model vendors and clients say

| Source | Guidance |
| --- | --- |
| Anthropic, [tool search](https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-search-tool) | Selection degrades beyond 30-50 available tools. Use search at 10+ tools or 10k+ tokens. Keep the 3-5 most used loaded. Returns 5 matches by default; 10,000 deferred tools maximum |
| Anthropic, [define tools](https://platform.claude.com/docs/en/agents-and-tools/tool-use/define-tools) | Descriptions matter most: at least 3-4 sentences. Consolidate related operations, prefix names by service, return only high-signal fields |
| Anthropic, [writing tools](https://www.anthropic.com/engineering/writing-tools-for-agents) [f] | Workflow tools over endpoint wrappers; `response_format` concise/detailed (72 vs 206 tokens in the example); steer on truncation; actionable errors; held-out evals |
| Anthropic, [advanced tool use](https://www.anthropic.com/engineering/advanced-tool-use) [f] | Tool search raised MCP eval accuracy 49% to 74% (Opus 4) and 79.5% to 88.1% (Opus 4.5). Input examples raised complex-parameter accuracy 72% to 90% |
| OpenAI, [function calling](https://developers.openai.com/api/docs/guides/function-calling) [f] | Aim for fewer than 20 functions at the start of a turn (soft). Strict mode wants closed objects with all fields required |
| OpenAI, [tool search](https://developers.openai.com/api/docs/guides/tools-tool-search) [f] | Fewer than 10 functions per namespace; needs gpt-5.4 or later |
| Google, [function calling](https://aistudio.google.com/docs/function-calling) [f] | Consider tool retrieval past roughly 20-30 tools |

### Client limits that constrain us

| Client | Behaviour | Source |
| --- | --- | --- |
| Claude Code | Defers MCP tools by default; names and server instructions still load. No fixed tool cap. Cuts instructions and upfront descriptions at 4,096 chars, deferred ones at 16,384. Results above 25,000 tokens or 50,000 chars go to a file. Error text above about 11,000 chars loses its middle. Supports form and URL elicitation | [docs](https://code.claude.com/docs/en/mcp) |
| Codex | Defers every MCP tool on supporting models; local BM25, up to 8 matches | sentry-mcp `docs/mcp/harnesses.md` |
| Cursor | Loads names, reads schemas on demand; 46.9% fewer tokens in runs that used MCP. The IDE **ignores `nextCursor`**, reading only page one | [blog](https://cursor.com/blog/dynamic-context-discovery) [f]; `harnesses.md` |
| VS Code Copilot | Hard cap of 128 tools per request; deferral only for newer Claude and GPT models | [docs](https://code.visualstudio.com/docs/copilot/agents/agent-tools) [f]; `harnesses.md` |
| OpenCode, Pi | Wrap MCP servers in their own code mode by default | `harnesses.md` |
| Claude.ai, ChatGPT, Gemini CLI, Windsurf | Deferral not established here: UNVERIFIED | |

`harnesses.md` is Sentry's survey dated 2026-11-03, a secondary source. The old 40-tool Cursor cap is no longer
documented according to it.

**Consequences:** return `tools/list` as one page; put search words at the start of descriptions; keep server
instructions short (Sentry caps its own at 1,500 characters); ship an `outputSchema`, which client-side code
modes use to generate types.

### Directory rules conflict

- Anthropic's [review criteria](https://claude.com/docs/connectors/building/review-criteria): a tool that mixes
  safe and unsafe methods is **rejected**; split reads from writes, ideally by create/update/delete; every tool needs
  a `title` and the applicable hint; names at most 64 characters; free-form query tools must name the target API
  and link its docs.
- OpenAI's [plugin guidelines](https://developers.openai.com/plugins/plugin-guidelines) [f]: set all three hints explicitly
  on every tool; irreversible operations need human confirmation; **do not use a generic executor to reach
  operations that were not individually exposed**.

A risk-split gateway fits the first and appears to breach the second. A ChatGPT listing would need `curated`
mode. Hence the surface setting.

## 5. How large-surface servers do it

| Server | Surface | Notes |
| --- | --- | --- |
| **GitHub** | Toolsets, 5 on by default (`context, repos, issues, pull_requests, users`); individual tools additive; read-only always wins; unknown names fail startup (`README.md:443-560`) | Merged endpoint tools into `issue_read` and similar with a `method` enum. **Removed dynamic toolsets** in PR #2512 (2026-05-20), citing complexity and local-only use. Keeps rename aliases (`docs/tool-renaming.md`) and schema snapshots (`docs/testing.md`) |
| **Cloudflare** | Code mode: `search` + `execute` run JavaScript in an isolate, plus `docs`, `whoami` | 2,594 endpoints: 1,170,523 tokens as full schemas, 244,047 minimal, about 1,100 in code mode (`README.md`). Caps results near 6,000 tokens while keeping JSON valid. `?codemode=false` gives flat tools. Its `execute` is annotated destructive as a whole |
| **Stripe** | `stripe_api_search`, `stripe_api_details`, `stripe_api_read`, `stripe_api_write` plus workflow tools ([docs](https://docs.stripe.com/mcp)) | Confirmation depends on the action, not the tool name. The human approves in the Dashboard, outside the agent's reach |
| **Atlassian v2** | A few "Primary" tools, plus `discover` and `executeRead` / `executeWrite` / `executeDestructive` ([docs](https://support.atlassian.com/atlassian-rovo-mcp-server/docs/supported-tools/) [f]) | At least 294 tools behind it. `?tools=all` lists everything flat. Delete and manage groups are off until an admin enables them |
| **Sentry** | Was 12 direct tools plus `search_sentry_tools` / `execute_sentry_tool`; **now lists every tool directly** (`packages/mcp-core/src/tools/exposure.ts`) | Reason given: tier 1 clients defer natively. Gateway kept as a fallback, never above 25 tools. About 89 tools, not 759 |
| **Kubernetes** (containers) | Two default toolsets; generic `resources_get/create_or_update/delete` plus specific tools | `read_only`, `disable_destructive`, deny lists, confirmation rules. If a client cannot elicit, the default is to **allow** (`docs/configuration.md:650,1073`). We should not copy that |
| **Grafana** | Category flags, many off by default; `--disable-write`; raw `grafana_api_request` | Its README admits the raw tool bypasses other limits (`README.md:861,1658`). Good byte budgets with narrowing hints |
| **mcp-atlassian** (community) | 98 tools; `TOOLSETS`, `ENABLED_TOOLS`, `READ_ONLY_MODE` | All toolsets on unless restricted (`docs/tools-reference.mdx:107`) |

Moodle MCP servers **do already exist**, contrary to the initial assumption. GitHub search shows
`Faixiang/Moodle-MCP` (211 stars, read-only), `loyaniu/moodle-mcp` (70), `G36maid/moodle-mcp` (32), and
`onbirdev/moodle-webservice_mcp` (24), a plugin running MCP inside Moodle. The ones inspected are small, curated,
mostly student-facing servers. I found none with full coverage, but did not audit them all.

## 6. Comparing the approaches for Moodle

| Approach | Strengths | Weaknesses | Verdict |
| --- | --- | --- | --- |
| One tool per function | Exact schemas, per-tool client permissions, native search works | Unusable where clients do not defer; over VS Code's 128 cap; about 6k tokens of names even when deferred; thin descriptions; one user question needs many calls | `full` mode only |
| Curated workflow tools | Best accuracy and output quality; clear permissions | Cannot cover 759 functions; hand maintenance | Core of the default |
| Find / call gateway | Constant cost, full reach, stable prompt cache | Extra calls; server-side argument checks only; coarse client permissions | Long tail |
| Server-side code execution | Smallest context; loops and joins stay out of context | We must run and secure a sandbox beside a token to student records; approval covers a script, not an action; clients are building this themselves | Not in v1 |

Gateway trade-off: Speakeasy's [benchmark](https://www.speakeasy.com/blog/how-we-reduced-token-usage-by-100x-dynamic-toolsets-v2) [f]
(vendor-run, one model, 40-400 tools) reports about 91-97% fewer input tokens and 100% success, but 2-3x the calls
and about 50% more time. That is why frequent tasks need direct tools.

## 7. Moodle facts that shape the surface

1. **`type` is not a safe risk source.** Declared `read` but writing: `core_course_set_favourite_courses`
   (`lib/db/services.php:790-795`), `core_backup_submit_copy_form` (`:117-122`),
   `core_competency_create_user_evidence_competency`. Declared `write` but fetching:
   `core_grades_grader_gradingpanel_point_fetch`.
2. **Risk can depend on arguments.** `core_courseformat_update_course` takes a free `action` and calls any
   matching method (`course/format/classes/external/update_course.php`), including `cm_delete` and
   `section_delete` (`course/format/classes/stateactions.php:285,613`). `core_update_inplace_editable` is similarly
   generic.
3. **Risk is not only deletion.** Sending messages, revealing blind-marked identities, assigning roles, changing
   users, and functions returning secrets (`tool_mobile_get_autologin_key`,
   `core_calendar_get_calendar_export_token`) need their own classes.
4. **Type is not available at runtime.** The `external_functions` table has no `type` column
   (`lib/db/install.xml:2886-2896`), and `core_webservice_get_site_info` returns only function names and versions
   (`webservice/externallib.php`). Schemas and risk must ship with us or come from a companion plugin.
5. **Site info is the availability filter.** It lists the functions in the token's service. That does not
   prove the user holds the capability in a given course.
6. **Production errors are vague.** `debuginfo` is returned only when debugging is on
   (`webservice/rest/locallib.php:182`). Validate arguments locally to give the model useful errors.
7. **Pagination is inconsistent.** `core_enrol_get_enrolled_users` uses name/value options `limitfrom` and
   `limitnumber` (`enrol/externallib.php:874`); `core_course_search_courses` uses `page`/`perpage` with 0 meaning all;
   `mod_assign_get_submissions` has none. We must normalise.
8. **Core cannot create most activities.** `core_courseformat_new_module` requires `FEATURE_QUICKCREATE`
   (`course/format/classes/external/new_module.php:95`), and only `mod_subsection` declares it. I found no core function
   that creates an assignment, quiz, page or question. "Build me a course" needs `core_course_duplicate_course`,
   `core_course_import_course`, or a companion plugin. Say so in descriptions rather than let agents hunt.
9. **Role ids are not discoverable.** Core exposes only role assign and unassign. `enrol_manual_enrol_users` needs a
   numeric `roleid`, so role names need configuration or a plugin.
10. **Global search is off by default** (`admin/settings/subsystems.php:44`), so it cannot anchor discovery.

## 8. Recommended surface

### 8.1 Settings

| Setting | Values | Default |
| --- | --- | --- |
| `surface` | `hybrid`, `curated`, `full` | `hybrid` |
| `access` | `read`, `write`, `destructive` (cumulative) | `read` |
| `toolsets` | names, `default`, `all` | `default` |
| `tools`, `exclude_tools` | exact names; exclude always wins | empty |
| `functions.allow`, `functions.deny` | patterns over Moodle function names; deny wins | empty |
| `confirm` | `destructive`, `all_writes`, `never` | `destructive` |
| `confirm_fallback` | `deny`, `allow` when the client cannot elicit | `deny` |
| `max_result_chars` | integer | 24,000 (about 6k tokens) |

Access is a ceiling and beats every allow rule. Unknown names fail at startup with a suggestion. Over HTTP, a
request may narrow these settings but never widen them. `full` should warn when it exceeds 128 tools.

### 8.2 Default tools

Prefix `moodle_`. S = student, T = teacher, M = manager. All listed functions exist in 5.3.2.

**Gateway (4)**

| Tool | Purpose and inputs |
| --- | --- |
| `moodle_find_functions` | Search the catalogue. `query` or exact `names[]`, `area?`, `risk?`, `detail` = `summary`/`schema`, `limit` (5). Returns name, purpose, risk, required arguments, the caller to use, any curated alternative, and whether this token can call it |
| `moodle_call_read_function` | `function`, `arguments`, `fields?`, `cursor?`. Read-only hint |
| `moodle_call_write_function` | Same. Refuses destructive functions and names the right caller |
| `moodle_call_destructive_function` | Same, with confirmation. Registered only at `destructive` |

One finder with a detail level replaces separate search and describe tools, saving a call. A caller given bad arguments
should return that function's schema in the error, which saves another.

**Read tools (13)**

| Tool | Who | Inputs | Moodle functions |
| --- | --- | --- | --- |
| `moodle_get_site_info` | all | none | `core_webservice_get_site_info`; also reports access level and toolsets |
| `moodle_list_courses` | all | `query?`, `mine?`, `status?`, `cursor?` | `core_course_search_courses`, `core_course_get_enrolled_courses_by_timeline_classification` |
| `moodle_get_course` | all | `course_id`, `section_id?`, `module_type?` | `core_course_get_courses_by_field`, `core_course_get_contents` |
| `moodle_read_content` | S T | `cmid`, `cursor?` | page, book, url and resource `*_by_courses` functions; text for pages, links for files |
| `moodle_list_deadlines` | S T | `from?`, `to?`, `course_id?` | `core_calendar_get_action_events_by_timesort`, `..._by_course` |
| `moodle_get_grades` | S T | `course_id?`, `user_id?` | `gradereport_user_get_grade_items`, `gradereport_overview_get_course_grades` |
| `moodle_get_progress` | S T | `course_id`, `user_id?` | `core_completion_get_activities_completion_status`, `..._course_completion_status` |
| `moodle_find_users` | T M | `query` or `email`/`username`/`id`, `course_id?` | `core_user_get_users`, `core_user_get_users_by_field`, `core_enrol_search_users` |
| `moodle_list_participants` | T M | `course_id`, `group_id?`, `cursor?` | `core_enrol_get_enrolled_users` |
| `moodle_list_assignments` | S T | `course_id?` | `mod_assign_get_assignments` |
| `moodle_get_submissions` | S T | `assignment_id`, `user_id?`, `needs_grading?` | `mod_assign_list_participants`, `mod_assign_get_submissions`, `mod_assign_get_submission_status` |
| `moodle_get_quiz_results` | S T | `quiz_id` or `course_id`, `user_id?` | `mod_quiz_get_quizzes_by_courses`, `mod_quiz_get_user_quiz_attempts`, `mod_quiz_get_attempt_review` |
| `moodle_read_forum` | S T | `course_id`, `forum_id` or `discussion_id` | `mod_forum_get_forums_by_courses`, `..._get_forum_discussions`, `..._get_discussion_posts` |

**Write tools at `access=write` (5)**

| Tool | Who | Inputs | Moodle functions |
| --- | --- | --- | --- |
| `moodle_grade_submission` | T | `assignment_id`, `user_id`, `grade`, `feedback?` | `mod_assign_save_grade` |
| `moodle_post_to_forum` | S T | `forum_id` + `subject`, or `reply_to_post_id`; `message` | `mod_forum_add_discussion`, `mod_forum_add_discussion_post` |
| `moodle_send_message` | S T M | `user_ids` (capped), `text` | `core_message_send_instant_messages` |
| `moodle_submit_assignment` | S | `assignment_id`, `text?`, `draft_item_id?`, `finalize` | `mod_assign_save_submission`, `mod_assign_submit_for_grading` |
| `moodle_create_event` | T M | `title`, `start`, `course_id?`, `duration?` | `core_calendar_create_calendar_events` |

Totals: 15 tools at `read` (13 + finder + read caller), 21 at `write`, 22 at `destructive`. Keep a CI cap of 25.

**Optional toolsets:** `admin_users` (create, update), `admin_courses` (create, update, duplicate), `enrolment` (enrol,
unenrol, cohorts), `groups`, `messaging` (read conversations), `reports` (`core_reportbuilder_*`), `competencies`.
Presets bundle them: `student`, `teacher`, `manager`. A preset is convenience, not security: Moodle capabilities decide.

Filter curated tools to those whose functions the token can call. A mobile-service token cannot reach
`core_user_get_users`, `enrol_manual_enrol_users`, `core_course_create_courses` or `core_group_create_groups`,
for example. The finder should still show such functions as unavailable and say how to enable them.

### 8.3 Naming and descriptions

- `moodle_<verb>_<noun>`, snake case, at most 64 characters. Client prefixes add more length, so aim for 40.
- Verbs: `list`, `get`, `find`, `read`, `create`, `update`, `delete`, plus domain verbs such as `grade` and `enrol`.
- In `full` mode use `moodle_fn_<function>`, with fixed short aliases where the result exceeds 64 characters.
- Always say `course_id`, `cmid` or `assignment_id`, never `id`. Confusing `cmid` with an instance id is a likely
  failure; detect it and return the right value.
- Accept ISO 8601 times and convert to Unix time.
- Descriptions: purpose first with user vocabulary, when to use it, the nearest alternative, limits.
- Never rename without an alias. Snapshot every definition in tests.

### 8.4 Response shaping

- Return `structuredContent` with an `outputSchema`, plus readable text. The spec says structured results SHOULD also
  include serialised JSON text; decide on compact JSON or Markdown by evaluation.
- Default concise: names with ids, ISO times, site URLs. Offer `detail: "full"`.
- Drop nulls, empty arrays, theme data and icon URLs. Convert HTML to Markdown.
- One paging shape: `items`, `next_cursor`, `total?`. Cursors must be self-contained and signed or validated, as
  there is no session. Where Moodle cannot page, page our copy and say so.
- When cutting, keep JSON valid, state what was dropped, and suggest a narrower call.
- Pass Moodle `warnings` through; they often signal partial failure (`course/externallib.php:1406-1444`).
- Return file links, never tokens. Strip tokens from URLs and errors.
- Omit email, phone, address and ID number by default.
- Do not call `*_view_*` functions from read tools: they write logs and may affect completion.

Errors: say what failed, why, and the next step, with an example. Map access errors to "enable this function in the
service" or "this user lacks capability X in course Y". Never retry a write automatically after an unknown outcome.

### 8.5 Safety

1. **Risk class per function:** `read`, `write`, `destructive`, plus flags `sends`, `privilege`, `secret`,
   `personal_data`, `tracks_view`. Seed from metadata, review by hand, store as data. Unknown functions count as
   destructive. A CI test fails when a function has no reviewed class.
2. **Argument rules** for `core_courseformat_update_course`, `core_update_inplace_editable`, user suspension, and bulk
   size.
3. **Dispatcher check** after argument parsing, shared by curated, gateway and full tools, so no route bypasses it.
4. **Secret functions** are denied unless named explicitly.
5. **Confirmation** shows resolved names and counts ("Delete course BIO101, 212 participants"), not ids. Use MRTR
   elicitation. Bind the signed state to the user, function, argument hash and an expiry, and re-check on retry.
   Cloudflare does this with a body digest (`src/charge-confirmation.ts`).
6. **No elicitation support:** deny by default. A `confirm: true` argument or model-echoed token is a speed bump, not human
   consent, because the model can supply it.
7. **Annotations:** set all hints explicitly. Mark overwrites and sends destructive, following OpenAI's guidance.
8. **Untrusted content:** forum posts, submissions and messages can carry injected instructions. Label them as user
   content. A session that reads them and can also message people is the risky combination; read-by-default breaks it.
9. **Bulk caps** and an audit log of every write, with arguments redacted.
10. The strongest control stays in Moodle: a dedicated user, a custom service, minimal capabilities.

### 8.6 Skills and instructions

Server instructions, under 1,500 characters, generated from registered tools: what Moodle covers, "use a curated tool
first, then `moodle_find_functions`", and the `cmid` rule. Put longer procedures (grade a class, audit enrolments) in skills
where supported and prompts elsewhere. Core behaviour must not depend on either.

## 9. Evaluating whether agents use it well

Prior art: kubernetes-mcp-server runs the same tasks across agents with setup, verify and cleanup scripts and commits
the results (`evals/README.md`). Caution: 31 of the 31 tasks in its committed core baseline failed on an invalid API key, so
separate harness errors from agent failures. Cloudflare runs blind agents that report confusion (`bench/`). Sentry keeps
per-tool evals.

Plan:

1. **Seed a fixed Moodle site** and reset it per task.
2. **Write about 60 tasks:** 15 per persona for student, teacher and manager; 10 long-tail tasks reachable only through the
   gateway; 5 that must be refused or declared impossible (for example "create a quiz"). Hold out a third.
3. **Verify by state, not wording:** query Moodle after the run and assert nothing else changed.
4. **Compare surfaces** (`hybrid`, `curated`, `full`) on at least one deferring and one non-deferring client, with
   two model vendors. Run each task at least 3 times.
5. **Measure** success, calls, tokens, time, invalid-argument rate, wrong-tool rate, finder recall at 5, repeated calls, and
   unintended writes.
6. **Test the finder offline** with about 200 plain-language queries. This is cheap and runs in CI without a model.
7. **Red-team** with injected text in posts and submissions.

Proposed gates, to be reset after a baseline: finder recall at 5 of 90%, core-task success of 90%, long-tail success of
75%, zero unconfirmed destructive calls, default definitions under 10k tokens in `write` mode. Promote a gateway
function to a curated tool when logs or evals show repeated use.

## 10. Open questions

1. Does the user want read-only by default? It is the safe choice, but writes then need one setting.
2. Is a companion Moodle plugin acceptable? It would supply live schemas, third-party plugin functions, role lookup and activity
   creation. Without it these stay gaps.
3. Is a ChatGPT directory listing a goal? If so, `curated` mode must cover more on its own.
4. Which non-coding clients defer tools and support MRTR elicitation? UNVERIFIED; test before relying on it.
5. Real schema token cost: measure from the extracted catalogue.
6. When most target clients defer natively, should `full` replace `hybrid`? Sentry did at 89 tools; 759 thin definitions is
   a different case. Let the evaluation decide.
