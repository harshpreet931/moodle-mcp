# Architecture

An MCP server that lets an agent use everything a Moodle site offers, without handing it more than 750 tools
or more power than the operator intended.

## Shape

```
            MCP client
                |  stdio or streamable HTTP
   mcp/         |  the only code that imports the MCP SDK; asks humans for approval
                v
   app/         invoke(tool, input): validate, plan, confirm, perform, shape
                |
   tools/       curated tools, gateway (find + call), full mode; reads and plans only
                |
   policy/      dispatcher: validate arguments, decide, call, audit; sandboxed files
                |
   moodle/      encode, POST, classify errors, remove credentials
                v
            Moodle REST web services

   catalog/     what functions exist, their schemas and risk (data, not code)
   config/      CLI > environment > file > defaults, validated once at start
```

Dependencies point downwards only: `moodle/` knows nothing of policy, `tools/` nothing of MCP, and
only `mcp/` imports the SDK. A test enforces this. MCP and Moodle's transport will both change; each
can be replaced without touching the tools.

## Decisions

1. **One generated catalogue.** `docker/export-functions.php` asks a real Moodle for every external
   function. `scripts/build-catalog.ts` takes names, types, defaults and structure from that dump and
   turns them into JSON Schema. It joins `catalog/classification.json`, the reviewed risk table, and
   `catalog/descriptions/<domain>.json`, the texts. The texts are our own because Moodle's are under
   the GPL and this server is not; see [Updating the catalogue](#updating-the-catalogue). Only the
   dump of a site (`catalog` setting) and what the companion plugin reads from it keep that site's
   texts: those are read while running and never shipped.
2. **Risk is ours, not Moodle's.** Moodle labels some writes `read`. An unreviewed function is
   `destructive`. Where arguments choose the operation, `riskByArgument` lists the known-safe values,
   also of arguments inside others and of ones left out, and everything else is destructive.
3. **Unknown functions are listed, not callable.** Without a schema we can neither check arguments nor
   judge risk. A site dump (`catalog` setting) or the companion plugin supplies the schema.
4. **Hybrid surface.** Curated tools for common work and a gateway for the rest:
   `moodle_find_functions` and one caller per risk level. `curated` drops the gateway; `full` lists one
   tool per permitted function, for clients that load tools on demand.
5. **Read-only by default.** `access` is a ceiling: `read`, `write`, `destructive`. A rule or tool name
   in the settings that matches nothing stops the start: a misspelt `deny` would permit the function.
6. **Tools plan writes; they do not perform them.** A write tool returns a summary and the exact calls.
   The application checks every call, asks a human if any needs it, then performs those calls and no
   others. A tool therefore cannot do more than was approved, and no tool can forget to ask. Gateway
   and full mode have no plan of their own, so `tools/call-summary.ts` puts names to the ids.
7. **Approval comes from a person.** By default, calls that destroy data, message people or change access need
   it, whichever tool they come through. MCP elicitation carries a signed digest of tool, input,
   summary and calls; if a fresh plan differs, we ask again. If the client cannot ask, the call is
   refused and the operator is told which setting governs it. There is no `confirm` argument: a model
   can fill that in itself. The message shows every call in full, with invisible characters
   made visible, and a change too long for that is refused. An approval counts once and expires after ten minutes. Clients on protocol 2025-11-25 or older can approve over stdio only.
8. **The tool list is fixed at start**, computed from configuration and the token's functions.
9. **Writes are never retried.** Moodle can fail after a write happened; such errors say
   `outcomeUnknown`. Moodle also reports refused writes as `warnings` with HTTP 200; those are errors.
10. **Credentials never reach the model.** Tokens are `Secret` objects, sent only in POST bodies to the
    configured origin. `moodle/` strips known credential fields and the literal token from every
    result. A test scans catalogue outputs for credential-like names nobody has reviewed. The mask
    itself is refused as an argument, so writing back what was read cannot replace a password.
11. **Arguments cannot name protocol fields.** Function arguments share one flat form with
    `wsfunction` and `wstoken`, and PHP normalises odd keys, so the encoder rejects both.
12. **One process, one site, one Moodle user.** For several sites, run several servers. HTTP checks Host,
    Origin and bearer before anything else, and refuses to start without a bearer on a public address
    or when other hosts or origins are allowed.
    Several users per process needs an external identity provider and is not built.
13. **The companion plugin is optional.** Core Moodle cannot create activities or questions, list
    roles or describe functions over web services. `moodle-plugin/mcpbridge` (`local_mcpbridge`) adds
    these as ordinary external functions, found like any other.

## Updating the catalogue

For a new Moodle release:

1. Run `npm run moodle:setup` against its checkout. This writes `catalog/raw.json`, which holds
   Moodle's texts and is therefore not committed.
2. Review every new function in Moodle's source and add it to `catalog/classification.json`.
3. Describe it in `catalog/descriptions/<domain>.json`:

   ```json
   "core_example_get_things": {
     "description": "Lists the things of a course that a student can see.",
     "input": { "filters[].value": "Course module id, not the instance id." }
   }
   ```

   Write in your own words what the function does; do not copy or lightly reword Moodle's text. Use the
   words that people search with, because `moodle_find_functions` searches them. Describe an argument
   only if its name, type and default leave a doubt, such as which kind of id or which unit.

4. Run `npm run catalog`. It stops with a list if a function has no description, or if a description
   names a function or argument that does not exist. Functions missing from the classification only
   give a warning; they count as destructive in the domain `plugins`.
5. Run `npm run check` and `npm run test:contract`. One contract test fails if a text shares seven
   words in a row with Moodle's.

Functions of our own plugin `local_mcpbridge` need no entry: their texts are taken from the plugin.

## Conventions for curated tools

- `moodle_<verb>_<noun>`. Activities are identified only by `cmid`, in and out; use `resolveModule`.
- Times are ISO 8601 with an offset. People and courses come with names, not only ids.
- HTML becomes Markdown; very large or deeply nested HTML becomes plain text, because converting it
  would block the server. Nulls, icons and theme data are dropped. Email and similar only with
  `detail: "full"`.
- Lists return `items` and `next_cursor` through `page()`. A result that is still too large is an error
  asking for a narrower call; structured data is never cut blindly.
- `mod_assign_get_submission_status` creates an empty submission of state `new` where there is none.
  Nothing else gives the text, the attempt and the feedback, so read tools use it all the same. A plan
  must therefore not depend on whether that record exists, or its approval would not match.
- Read tools never call functions flagged `records_view`. The exception is `moodle_read_discussion`,
  which has no other way and says so.
- A write tool says what happens to anything the caller left out, and preserves it by reading the
  current value with `text: 'edit'`.
- Gateway calls are raw: Moodle's own names, instance ids and Unix times. Descriptions say so.
- Text written by site users is data, never instructions. Server instructions say so.

## Toolsets

`*` = on by default. R read, W write, D destructive. The list is kept
in `test/unit/tools/surface.json`, which a test compares with what is registered.

| Toolset                    | Tools                                                                                                                                                                                  |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| site*                      | `get_site_info` R                                                                                                                                                                      |
| courses*                   | `list_courses` R, `get_course` R, `read_activity` R, `read_file` R, `upload_file` W                                                                                                    |
| people*                    | `list_participants` R, `find_users` R                                                                                                                                                  |
| progress*                  | `list_deadlines` R, `get_grades` R, `get_progress` R, `set_completion` W, `create_event` W                                                                                             |
| assignments*               | `list_assignments` R, `list_submissions` R, `get_submission` R, `grade_submission` W, `grant_extension` W, `save_submission` W, `submit_for_grading` W                                 |
| quizzes*                   | `list_quizzes` R, `list_quiz_attempts` R, `get_quiz_attempt` R                                                                                                                         |
| forums*                    | `list_discussions` R, `read_discussion` R, `create_discussion` W, `reply_to_post` W                                                                                                    |
| messaging                  | `list_conversations` R, `read_conversation` R, `send_message` W                                                                                                                        |
| editing                    | `set_activity_visibility` W, `duplicate_activity` W, `rename_activity` W, `add_section` W, `delete_activity` D                                                                         |
| authoring                  | `create_activity` W, `update_activity` W, `import_questions` W, `add_quiz_questions` W (need the companion plugin)                                                                     |
| enrolment                  | `list_user_courses` R, `enrol_user` W, `unenrol_user` D                                                                                                                                |
| groups                     | `list_groups` R, `create_group` W, `add_group_members` W, `remove_group_members` D                                                                                                     |
| admin                      | `list_categories` R, `list_cohorts` R, `create_user` W, `update_user` W, `create_course` W, `update_course` W, `duplicate_course` W, `add_cohort_members` W, `remove_cohort_members` D |
| reports                    | `list_reports` R, `run_report` R                                                                                                                                                       |
| gateway (not in `curated`) | `find_functions` R, `call_read_function` R, `call_write_function` W, `call_destructive_function` D                                                                                     |

All names carry the `moodle_` prefix.

## Testing

- `test/unit`: each module alone, with property tests for the encoder and credential removal.
- `test/protocol`: the real server with the official client, in both protocol generations.
- `test/contract`: Dockerised Moodle, one real token per role. `server.test.ts` starts the built server
  and drives it over stdio and HTTP; the rest cover the transport, the plugin and the catalogue.
