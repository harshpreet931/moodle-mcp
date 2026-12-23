# Settings

- [Access and approval](#access-and-approval)
- [Tools](#tools)
- [All settings](#all-settings)

## Access and approval

`access` is the most that any call may do:

| `access`         | Permits                                                             |
| ---------------- | ------------------------------------------------------------------- |
| `read` (default) | Looking at things                                                   |
| `write`          | Also creating and changing                                          |
| `destructive`    | Also what loses data: deleting, unenrolling, removing group members |

`confirm` says which of those calls a person must approve:

| `confirm`         | A person is asked about                                         |
| ----------------- | --------------------------------------------------------------- |
| `risky` (default) | Calls that destroy data, send private messages or change access |
| `writes`          | Every change                                                    |
| `never`           | Nothing                                                         |

With `risky`, this is how the server's own tools behave once `access` permits them:

- **Asked:** deleting an activity; removing people from a course, group or cohort; sending a private
  message; enrolling people; adding them to a group or cohort, which can open restricted activities;
  creating or changing an account; copying a course, which can enrol others.
- **Not asked:** grades and feedback, extensions, handing in work, completion, calendar events, forum
  posts and announcements, creating a course, group, section, activity or question, and changing,
  hiding, renaming or copying an activity.

Moodle itself may notify people about things in the second list: an announcement goes to everyone in
the course. If you want to see each of them first, use `--confirm writes`.

The question goes to the person through the client, not to the model. It says what will happen, with
names instead of ids where the server can look them up, and shows the exact calls in full. A change too
long to show is refused, so that nothing is approved unseen. An approval counts once and expires after
ten minutes.

If the client cannot show questions, the call is refused. Then use a client that supports MCP
elicitation, as Claude Code does, or decide that `confirm: never` is acceptable. Clients on protocol
2025-11-25 or older can show them over stdio only.

`deny`, `allow` and `exclude-tools` narrow this further. A name that matches nothing stops the start,
so that a misspelt rule cannot go unnoticed. Every call to Moodle is written to the audit log.

Text on a Moodle site is written by many people, and some of it may try to instruct the assistant. The
server marks it as data, but no server can promise that a model never follows it. Limits on access and
approval by a person are the real protection.

## Tools

Common work has its own tools, 57 of them, in these sets.

| Toolset     | On by default | For                                                                                          |
| ----------- | ------------- | -------------------------------------------------------------------------------------------- |
| site        | yes           | Who you are, what is available and why something is not                                      |
| courses     | yes           | Courses, their outline, activities and files                                                 |
| people      | yes           | Participants and finding users                                                               |
| progress    | yes           | Deadlines, grades, completion, calendar events                                               |
| assignments | yes           | Submissions, handing in, grading, extensions                                                 |
| quizzes     | yes           | Quizzes, attempts and their answers                                                          |
| forums      | yes           | Discussions, replies, announcements                                                          |
| messaging   | no            | Private messages                                                                             |
| editing     | no            | Show, hide, copy, rename and delete activities; add sections                                 |
| authoring   | no            | Create and change activities and questions (needs the [plugin](install.md#companion-plugin)) |
| enrolment   | no            | Enrol and unenrol                                                                            |
| groups      | no            | Course groups                                                                                |
| admin       | no            | Users, courses, categories, cohorts                                                          |
| reports     | no            | Custom reports                                                                               |

Choose with `--toolsets default,editing,groups` or `--toolsets all`. More tools cost the model more
room in every conversation: the default list is about 49,000 characters of JSON at `read` and 63,000
at `write`.

For everything else there are `moodle_find_functions` and one tool for each risk that calls a function
it found. `--surface curated` leaves these out. `--surface full` lists every function as a tool, for
clients that load tools on demand.

There are also five prompts, such as _Plan my week_ and _Grade an assignment_, each offered when the
tools it needs are listed, and the resource `moodle://course/{course_id}`.

## All settings

Flags win over environment variables, which win over the config file. Name the file with `--config`; it
is never looked for. [examples/minimal.json](../examples/minimal.json) and
[examples/full.json](../examples/full.json) show it, and [config.schema.json](../config.schema.json)
describes it to editors.
Secrets have no flag, because other users of a machine can see command lines. In the file write
`{ "env": "NAME" }` or `{ "file": "path" }` for them. Separate lists with commas.

| Flag                     | Variable                              | In the file                | Default     | Meaning                                                                                                                              |
| ------------------------ | ------------------------------------- | -------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `--config`               | `MOODLE_MCP_CONFIG`                   |                            |             | Config file. Never looked for in the working directory.                                                                              |
| `--profile`              | `MOODLE_PROFILE`                      |                            |             | Which of the "profiles" in the config file to apply.                                                                                 |
| `--url`                  | `MOODLE_URL`                          | `site.url`                 |             | Address of the Moodle site. Required.                                                                                                |
| `--token-file`           | `MOODLE_TOKEN`<br>`MOODLE_TOKEN_FILE` | `site.token`               |             | Web service token of the Moodle user to act as. Required.                                                                            |
| `--timeout-ms`           | `MOODLE_TIMEOUT_MS`                   | `site.timeoutMs`           | `30000`     | How long to wait for one answer from Moodle.                                                                                         |
| `--max-concurrency`      | `MOODLE_MAX_CONCURRENCY`              | `site.maxConcurrency`      | `4`         | How many requests to Moodle may run at once.                                                                                         |
| `--catalog`              | `MOODLE_CATALOG`                      | `site.catalog`             |             | This site's own functions, as printed by docker/export-functions.php.                                                                |
| `--roles`                | `MOODLE_ROLES`                        | `site.roles`               | `none`      | Role ids by short name. Moodle offers no way to list them.                                                                           |
| `--access`               | `MOODLE_ACCESS`                       | `policy.access`            | `read`      | The most that any call may do. Overrides every other rule.                                                                           |
| `--confirm`              | `MOODLE_CONFIRM`                      | `policy.confirm`           | `risky`     | Which calls a person must approve: those that destroy data, message people or change access; everything that is not a read; or none. |
| `--allow`                | `MOODLE_ALLOW`                        | `policy.allow`             | `none`      | Permit only these Moodle functions. Empty permits all.                                                                               |
| `--deny`                 | `MOODLE_DENY`                         | `policy.deny`              | `none`      | Refuse these Moodle functions. Always wins.                                                                                          |
| `--unblock`              | `MOODLE_UNBLOCK`                      | `policy.unblock`           | `none`      | Permit these functions although they return credentials or bypass policy.                                                            |
| `--surface`              | `MOODLE_SURFACE`                      | `surface.surface`          | `hybrid`    | Which tools to list: curated ones and a gateway to all functions, curated ones only, or one tool for each function.                  |
| `--toolsets`             | `MOODLE_TOOLSETS`                     | `surface.toolsets`         | `default`   | Groups of curated tools to list, "default" or "all".                                                                                 |
| `--tools`                | `MOODLE_TOOLS`                        | `surface.tools`            | `none`      | Further tools to list.                                                                                                               |
| `--exclude-tools`        | `MOODLE_EXCLUDE_TOOLS`                | `surface.excludeTools`     | `none`      | Tools to leave out. Always wins.                                                                                                     |
| `--max-result-chars`     | `MOODLE_MAX_RESULT_CHARS`             | `surface.maxResultChars`   | `24000`     | Characters of JSON that one result may use.                                                                                          |
| `--files-root`           | `MOODLE_FILES_ROOT`                   | `filesRoot`                |             | The only directory for uploads and downloads. It must exist. Unset: no access to local files.                                        |
| `--audit-log`            | `MOODLE_AUDIT_LOG`                    | `auditLog`                 |             | Where to append the audit log. Unset: standard error.                                                                                |
| `--transport`            | `MOODLE_TRANSPORT`                    | `transport.kind`           | `stdio`     | How clients connect. The other transport settings apply to http only.                                                                |
| `--http-host`            | `MOODLE_HTTP_HOST`                    | `transport.host`           | `127.0.0.1` | Address to listen on. One beyond this machine needs a bearer and rules out files-root.                                               |
| `--http-port`            | `MOODLE_HTTP_PORT`                    | `transport.port`           | `3000`      | Port to listen on.                                                                                                                   |
|                          | `MOODLE_HTTP_BEARER`                  | `transport.bearer`         |             | Secret that clients must send. Required when others than this machine can connect.                                                   |
| `--http-allowed-hosts`   | `MOODLE_HTTP_ALLOWED_HOSTS`           | `transport.allowedHosts`   | `none`      | Host names clients may use, besides this machine and the listening address.                                                          |
| `--http-allowed-origins` | `MOODLE_HTTP_ALLOWED_ORIGINS`         | `transport.allowedOrigins` | `none`      | Web pages that may connect. Empty: none.                                                                                             |

`node dist/cli.js config` shows every setting in use and where it came from. `--help` lists what each
one accepts.
