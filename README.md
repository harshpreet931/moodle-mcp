<p>
<picture>
  <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme: dark)" srcset="assets/still-dark.svg">
  <source media="(prefers-reduced-motion: reduce)" srcset="assets/still-light.svg">
  <source media="(prefers-color-scheme: dark)" srcset="assets/hero-dark.svg">
  <img src="assets/hero-light.svg" width="100%" alt="AI for Moodle that raises its hand. A raised hand drawn in black dots asks: Unenrol 3 students? Yes or No. Yes is circled in red pen.">
</picture>
</p>

# Moodle MCP server

An [MCP](https://modelcontextprotocol.io) server that lets Claude Code, Claude Desktop, Cursor and other
AI assistants work with a Moodle site: courses, deadlines, grading, forums, enrolments.

It starts read-only. When you let it change things, it stops and asks a person before it deletes
something, sends a private message, or enrols or removes anybody.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/demo-dark.svg">
  <img src="assets/demo-light.svg" width="100%" alt="A teacher asks who still owes the osmosis lab report. Two tools answer: 8 of 13 have not handed it in, Sofia has an extension and Dylan is suspended. The teacher says: send them a reminder. A hand goes up with a question: send a private message to 6 people? No is circled in red pen, and nothing was changed.">
</picture>
</p>

Drawn from a recorded session on an invented school; the approval was answered in a small test client. The
picture is shortened: the real question names all six people and shows the whole message.

## Try it on a school that does not exist

You need Docker, git and Node.js 21 or later.

```sh
git clone https://github.com/harshpreet931/moodle-mcp
cd moodle-mcp
scripts/setup.sh --claude
```

This starts a real Moodle on your machine, fills it with nine courses and some fifty invented people,
and connects Claude Code. The first run downloads Moodle to `../moodle`, so it takes a few minutes. For
another client, leave out `--claude` and paste the configuration that the script prints.

You are now Ingrid Solberg, who teaches biology and is behind on her marking. Ask:

> Who still owes me the osmosis lab report?

### Make it raise its hand

So far it can only look. Let it make changes and send messages, on the invented school:

```sh
claude mcp remove moodle
claude mcp add --scope user moodle -- node "$PWD/dist/cli.js" \
  --url http://localhost:8420 --token-file "$PWD/docker/token" \
  --access write --toolsets default,messaging
```

If your `node` is older than 21, use the path that `scripts/setup.sh` printed. In a new session, ask again,
and then:

> Send them a reminder.

Claude Code may first ask whether it may use the tool; that question is its own. Then comes the one in the
picture above, with all six names, the whole message and the exact calls to Moodle. Say no and nothing is
sent. Say yes and six people who do not exist are told off.

## Use it with your own Moodle

You need a web service token. An administrator makes one in _Site administration_, and
[seven steps](docs/install.md#get-a-moodle-token) show where to click. Put it alone in a file that only
you can read, then:

```sh
scripts/setup.sh --claude --url https://moodle.example.org --token-file ~/.moodle-token
```

No Docker this time. It builds the server, checks the connection and says what the token can and cannot
do. Did you try the example school first? Run `claude mcp remove moodle` before this, because the script
never replaces a server that is already there.

[Installing by hand, other clients and HTTP](docs/install.md)

## What you can ask

The assistant acts as one Moodle user, so what works depends on who that is. The name after each
request is the tool that does the work.

**Student**

- "What is due in the next two weeks?" `moodle_list_deadlines`
- "What did my teacher say about my lab report, and what should I fix first?" `moodle_get_submission`
- "Hand in the draft of my essay." `moodle_submit_for_grading` (write)

**Teacher**

- "What is waiting for me to grade, in all my courses?" `moodle_list_assignments`
- "Who is falling behind in Cell Biology, and how do you know?" `moodle_get_progress`
- "Give Sofia three more days for the essay." `moodle_grant_extension` (write)

**Administrator**

- "Which courses is Elif Yıldız in, and when was the last visit to each?" `moodle_list_user_courses`
- "Enrol these four people in Study Skills." `moodle_enrol_user` (write, asks first)
- "Copy Cell Biology for next term, without the students." `moodle_duplicate_course` (write, asks first)

Those marked _write_ need `--access write`. The administrator's need `--toolsets default,enrolment,admin`.

Common work has its own tools, 57 of them. For the rest, the assistant can search Moodle's other web
service functions and call them under the same rules. [All the toolsets](docs/settings.md#tools)

## Why you might trust it

- **It is read-only until you say otherwise.** `--access` is `read`, `write` or `destructive`. Nothing
  goes beyond it.
- **It is one Moodle user.** The token belongs to a person, and the assistant can never do more than that
  person can in Moodle.
- **The question goes to you, not to the model.** It shows names and the exact calls. If they change after
  you agree, you are asked again. Your client must support MCP elicitation, as Claude Code does. If it
  cannot show the question, the answer is no.
- **It writes things down.** Every call to Moodle goes to an audit log: a file you name with
  `--audit-log`, or else standard error.

It does not raise its hand for everything. This is what the default, `--confirm risky`, does once you
allow changes:

| Asks you first                                         | Does not ask                                  |
| ------------------------------------------------------ | --------------------------------------------- |
| Deleting, unenrolling, removing from a group or cohort | Grades, feedback, extensions                  |
| Private messages                                       | Forum posts and announcements                 |
| Enrolling, adding to a group or cohort                 | Handing in work                               |
| Creating and changing accounts, copying a course       | Creating, editing, hiding or renaming content |

An announcement reaches the whole course, so think about that column. `--confirm writes` asks before every
change. `--confirm never` asks about nothing.

Text on a Moodle site is written by many people, and some of it may try to instruct the assistant. The
server marks it as data, but no server can promise that a model never follows it. Low access and a person
who reads the question are the real protection. [Access and approval in full](docs/settings.md#access-and-approval)

## Is this the right server?

There are other Moodle MCP servers, and one may suit you better.

- **You teach, and nobody will give you a token.** [falkenslab/moodle-mcp](https://github.com/falkenslab/moodle-mcp)
  works through Moodle's web pages in your own browser.
- **You run the site and can install plugins.** [local_mcp](https://github.com/EduardoKrausME/moodle-local_mcp)
  runs inside Moodle and connects Claude or ChatGPT with OAuth.
- **You can get a token, and want one server for students, teachers and administrators, with limits you
  set.** This one.

It is young. It is developed and tested on Moodle 5.3, was also tested on 4.5, and has not been tried on
large production sites. [Our survey of the others](docs/research/prior-art.md) and
[the limits of this one](docs/troubleshooting.md#limits) are written down.

## Documentation

- [Install and connect](docs/install.md): tokens, clients, HTTP, Moodle versions, the companion plugin
- [Settings](docs/settings.md): access, approval, tools, every flag
- [Troubleshooting and limits](docs/troubleshooting.md)
- [Architecture](docs/ARCHITECTURE.md) and [adding a tool](docs/adding-a-tool.md)
- [Contributing](CONTRIBUTING.md)

## Licence

The server is under the [Apache License 2.0](LICENSE). The companion plugin and the PHP scripts in `docker/`
are under the [GPL, version 3 or later](moodle-plugin/mcpbridge/LICENSE), because they run inside Moodle.

This project is not affiliated with or endorsed by Moodle HQ. Moodle is a trademark of Moodle Pty Ltd.
