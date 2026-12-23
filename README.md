# Moodle MCP server

Lets an AI assistant work with a Moodle site: read courses, see what is due, hand in and grade
assignments, post in forums, enrol people. It speaks the
[Model Context Protocol](https://modelcontextprotocol.io) to the assistant and Moodle's own web
services to the site.

- The assistant acts as **one Moodle user**, the owner of the token, and can never do more than that
  user can in Moodle.
- It is **read-only until you say otherwise**. Even then a person approves whatever deletes data,
  messages people or changes who has access.
- Common work has its own tools, 57 of them. The other functions of the site are reached through a
  search and a call tool.

This project is not affiliated with or endorsed by Moodle HQ. Moodle is a trademark of Moodle Pty Ltd.

## Is this the right server?

Other Moodle MCP servers exist, and one of them may suit you better:

- A teacher who wants help in the browser today, without a token from an administrator:
  [falkenslab/moodle-mcp](https://github.com/falkenslab/moodle-mcp) drives Moodle's web pages.
- An administrator who can install plugins and wants to connect Claude or ChatGPT with OAuth: look at
  the `local_mcp` plugin, which runs inside Moodle.

This one fits when you can get a web service token and want an external server that covers students,
teachers and administrators, with limits you control. [docs/research/prior-art.md](docs/research/prior-art.md)
compares the servers we found.

## Try it with a local Moodle

One script sets up everything: a Moodle in Docker with example people and courses, and this server
connected to it. You need Docker, git and Node.js 21 or later.

```sh
scripts/setup.sh            # add --claude to connect Claude Code too
```

It ends with the commands and settings for your client. Repeating it keeps what is there. `--as`
chooses whom the assistant acts as, and `--help` lists the rest. For a Moodle that you already have:

```sh
scripts/setup.sh --url https://moodle.example.org --token-file ~/.moodle-token
```

The next section does the same by hand.

## Quick start

You need Node.js 21 or later and a [Moodle token](#get-a-moodle-token). The package is not on npm, so
build it:

```sh
cd moodle-mcp
npm ci
npm run build
```

On Node.js 21, `npm ci` warns about two development tools that want a newer version. The server does not
use them.

Put the token alone in a file that only you can read, for example `~/.moodle-token`
(`chmod 600 ~/.moodle-token`), and check the connection:

```sh
node dist/cli.js doctor --url https://moodle.example.org --token-file ~/.moodle-token
```

Then tell your client about it. Use absolute paths, because clients start servers in a directory of
their own.

**Claude Code**

```sh
claude mcp add moodle -- node /path/to/moodle-mcp/dist/cli.js \
  --url https://moodle.example.org --token-file /home/me/.moodle-token
```

**Claude Desktop** (`claude_desktop_config.json`), **Cursor** (`~/.cursor/mcp.json`) and most other
clients that start a server over stdio:

```json
{
  "mcpServers": {
    "moodle": {
      "command": "node",
      "args": ["/path/to/moodle-mcp/dist/cli.js"],
      "env": {
        "MOODLE_URL": "https://moodle.example.org",
        "MOODLE_TOKEN_FILE": "/home/me/.moodle-token"
      }
    }
  }
}
```

**HTTP**

```sh
(umask 077; openssl rand -hex 32 > ~/.moodle-mcp-bearer)   # once
MOODLE_URL=https://moodle.example.org MOODLE_TOKEN_FILE=~/.moodle-token \
MOODLE_HTTP_BEARER=$(cat ~/.moodle-mcp-bearer) \
  node dist/cli.js --transport http --http-port 3000
```

The endpoint is `http://127.0.0.1:3000/mcp`, and `/healthz` answers probes. Clients send the bearer in
the `Authorization` header. The server listens on this machine only unless you set `--http-host`. It
does not speak TLS: put a reverse proxy in front and name the public host with `--http-allowed-hosts`.
With either of these, or `--http-allowed-origins`, it refuses to start without a bearer; otherwise it
starts and warns. Everyone who connects acts as the same Moodle user.

## Moodle versions

Developed and tested on Moodle 5.3. The live test suite was also run on 4.5 LTS, where everything
works except what that version itself lacks:

- `moodle_list_quiz_attempts` needs a `user_id`, because 4.5 cannot list who has attempts.
- There are no question bank activities; import questions into a quiz instead.
- Moodle 4.5 does not check over web services whether a marker may release grades. 5.3 does.

5.0 to 5.2 should work but have not been tried. To test another version, check it out and run:

```sh
MOODLE_SRC=/path/to/moodle MOODLE_PORT=8421 COMPOSE_PROJECT_NAME=moodle-other \
MOODLE_WEBROOT=/var/www/html scripts/moodle-setup.sh   # MOODLE_WEBROOT only for 5.0 and older
```

Use a separate copy of this project for that: the script replaces `docker/manifest.json` and
`catalog/raw.json`.

## Get a Moodle token

An administrator does this once, under _Site administration_:

1. _General > Advanced features_: tick **Enable web services**.
2. _Server > Web services > Manage protocols_: enable **REST protocol**.
3. _Server > Web services > External services_: **Add** a service. Tick **Enabled** and **Authorised
   users only**. Under _Show more_, tick **Can download files**, which reading pages, books and
   files needs, and **Can upload files** if the assistant may hand in files.
4. Choose **Add functions** for that service. For the full set of tools add every function: the server
   and Moodle's permissions still limit what happens. To start small, add
   `core_webservice_get_site_info`, which is always needed, then the functions that `doctor` lists for
   the tools you want.
5. In the list of services choose **Authorised users** and add the person.
6. The person needs the capability `webservice/rest:use`. _Users > Permissions > Define roles_: allow
   it in a role that they hold in the whole site.
7. _Server > Web services > Manage tokens_: **Create token** for that person and service. Set _Valid
   until_, and _IP restriction_ if the server has a fixed address. Copy the token; Moodle shows it
   once.

Give each person their own token. A token for an administrator account gives the assistant the whole
site, so prefer an account that has only the roles it needs. Moodle's newer personal access tokens are
for another interface and do not work here.

## Access and approval

`access` is the most that any call may do:

| `access`         | Permits                                                             |
| ---------------- | ------------------------------------------------------------------- |
| `read` (default) | Looking at things                                                   |
| `write`          | Also creating and changing                                          |
| `destructive`    | Also what loses data: deleting, unenrolling, removing group members |

`confirm` says which calls a person must approve. `risky`, the default, covers calls that destroy
data, message people or change access. That includes putting people into a group and copying a course,
which can open restricted activities or enrol others. `writes` covers every change. `never` asks nothing.

The question goes to the person through the client, not to the model. It says what will happen, with
names instead of ids where the server can look them up, and shows the exact calls in full. A change too
long to show is refused, so that nothing is approved unseen. If the client cannot show questions, the call is refused. Then use another client, or
decide that `confirm: never` is acceptable. Older clients can show them over stdio only.

`deny`, `allow` and `exclude-tools` narrow this further. A name that matches nothing stops the start,
so that a misspelt rule cannot go unnoticed. Every call to Moodle is written to the audit log.

Text on a Moodle site is written by many people, and some of it may try to instruct the assistant. The
server marks it as data, but no server can promise that a model never follows it. Limits on access and
approval by a person are the real protection.

## Tools

| Toolset     | On by default | For                                                                                |
| ----------- | ------------- | ---------------------------------------------------------------------------------- |
| site        | yes           | Who you are, what is available and why something is not                            |
| courses     | yes           | Courses, their outline, activities and files                                       |
| people      | yes           | Participants and finding users                                                     |
| progress    | yes           | Deadlines, grades, completion, calendar events                                     |
| assignments | yes           | Submissions, handing in, grading, extensions                                       |
| quizzes     | yes           | Quizzes, attempts and their answers                                                |
| forums      | yes           | Discussions, replies, announcements                                                |
| messaging   | no            | Private messages                                                                   |
| editing     | no            | Show, hide, copy, rename and delete activities; add sections                       |
| authoring   | no            | Create and change activities and questions (needs the [plugin](#companion-plugin)) |
| enrolment   | no            | Enrol and unenrol                                                                  |
| groups      | no            | Course groups                                                                      |
| admin       | no            | Users, courses, categories, cohorts                                                |
| reports     | no            | Custom reports                                                                     |

Choose with `--toolsets default,editing,groups` or `--toolsets all`. More tools cost the model more
room in every conversation: the default list is about 49,000 characters of JSON at `read` and 63,000
at `write`.

For everything else there are `moodle_find_functions` and one tool for each risk that calls a function
it found. `--surface curated` leaves these out. `--surface full` lists every function as a tool, for
clients that load tools on demand.

There are also five prompts, such as _Plan my week_ and _Grade an assignment_, each offered when the
tools it needs are listed, and the resource `moodle://course/{course_id}`.

## Settings

Flags win over environment variables, which win over the config file. Name the file with `--config`; it
is never looked for. [examples/minimal.json](examples/minimal.json) and
[examples/full.json](examples/full.json) show it, and `config.schema.json` describes it to editors.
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

## Companion plugin

Moodle's web services cannot create activities or questions, list roles or describe their own
functions. The small plugin in [moodle-plugin/mcpbridge](moodle-plugin/mcpbridge/README.md) adds that.
The `authoring` tools need it; everything else works without it, except that role names other than
those already in use in a course must be given as ids with `--roles`.

## When something does not work

Run `doctor` with the same settings as the server. It shows the site, the user, how many functions the
token has, why each missing tool is missing, and which functions the token lacks.

| What you see                             | What to do                                                                                                                                                                             |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Invalid token`                          | Copy the token again, and check that it belongs to this site                                                                                                                           |
| `Access control exception`               | The service is disabled or lacks `core_webservice_get_site_info`, the person is not authorised for it or lacks `webservice/rest:use`, or the token expired or excludes this IP address |
| A tool is missing: `access` or `toolset` | Raise `access`, or add the toolset                                                                                                                                                     |
| A tool is missing: `not_in_service`      | Add the functions that `doctor` lists to the external service in Moodle                                                                                                                |
| A tool is missing: `policy`              | One of your own `allow`, `deny` or `exclude-tools` rules forbids it                                                                                                                    |
| A tool is missing: `files`               | Set `--files-root` to a directory that exists. Not possible when `--http-host` lets other machines connect                                                                             |
| "This token may not download files"      | Tick **Can download files** in the settings of the external service                                                                                                                    |
| A permission error                       | The Moodle user lacks the capability, is not enrolled, or the activity is hidden                                                                                                       |
| "may or may not have been made"          | The connection broke during a change. Look in Moodle before trying again; the server never repeats writes                                                                              |
| "Private calendar events are missing"    | Moodle cannot read this user's calendar because of a deleted course; see the limits below                                                                                              |
| Copying a large course times out         | Raise `--timeout-ms`, and look whether the copy exists before trying again                                                                                                             |

## Limits

- One process serves one site as one Moodle user. There is no login of its own.
- Tested against Moodle 5.3 only. The function catalogue comes from 5.3.2. On another version some
  functions may differ, which `doctor` points out; functions it does not know are listed but not callable until you give a
  `catalog` of your site, printed by `docker/export-functions.php`.
- Functions of third-party plugins need such a catalogue too. Until someone reviews them they count
  as destructive.
- Text you send, such as feedback and posts, is plain text. Markdown and HTML in it are not rendered.
  To replace formatted text with it, a tool asks for `drop_formatting: true`, so that no layout is
  lost unnoticed.
- Looking at a submission makes Moodle create an empty record for a student who has not started, as
  opening the grading page does. It changes no state, grade or completion.
- Dates in activity settings must fall in the years that Moodle's own forms offer, 1900 to 2050.
- PDF and Office files are not converted: they can be saved with `--files-root`, not read.
- Quizzes can be read and built, but not taken.
- Deleting a course in Moodle leaves the assignment extensions of its students in their calendars, and
  Moodle then fails to read those calendars. `moodle_list_deadlines` works around it and says so.
  Extensions that disappear with a single deleted assignment are cleaned up properly.
- Pages and posts over 200 KB of HTML, or nested very deeply, come as plain text without formatting.
- It has not been tried on large production sites.

## Development

The server runs on Node.js 21 and later, but the tests and scripts are run as TypeScript and need
Node.js 24. `scripts/setup.sh` prepares the rest. The steps one by one need Docker, and a Moodle
checkout with Composer dependencies at `../moodle` or in `MOODLE_SRC`.

```sh
npm ci
npm run moodle:setup    # a throwaway Moodle on http://localhost:8420, with tokens for each role
npm run moodle:demo     # optional: fills it with a small school to try things on
npm run check           # types, lint, format, unit and protocol tests; needs no Moodle
npm run test:contract   # builds, then tests against that Moodle; cleans up after itself
npm run dev -- doctor   # run from source
```

`moodle:demo` adds nine courses, some fifty invented people and their work. It writes
`docker/demo-manifest.json`: tokens, ids, and the expected answers to everyday questions, read from the
database. Repeating it adds only what is missing and reads the answers again. With `-- --fresh` it
deletes the demo courses and builds them again, with dates relative to today.

The function catalogue is built with `npm run catalog` from three sources: names, types and defaults
from a dump of a real Moodle, the reviewed risks in `catalog/classification.json`, and our own
descriptions in `catalog/descriptions`. For a new Moodle release, run `npm run moodle:setup` against it, then
classify and describe the new functions. Describe them in your own words; do not copy Moodle's texts.
[Updating the catalogue](docs/ARCHITECTURE.md#updating-the-catalogue) has the steps.

[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) explains the design, and
[docs/adding-a-tool.md](docs/adding-a-tool.md) how to extend it.

## Licence

The server is under the [Apache License 2.0](LICENSE). It is a separate program that talks to Moodle
over HTTP, and its function catalogue describes Moodle's functions in our own words.

Two parts are under the [GPL, version 3 or later](moodle-plugin/mcpbridge/LICENSE), like Moodle, because
they run inside Moodle and use its code:

- the companion plugin in `moodle-plugin/`
- the PHP scripts in `docker/`, which set up and export from the development site

Neither is in the npm package. Descriptions that the server reads from your own site while it runs are
that site's texts and are not part of this project.
