# Install and connect

- [With the script](#with-the-script)
- [By hand](#by-hand)
- [Get a Moodle token](#get-a-moodle-token)
- [HTTP](#http)
- [Moodle versions](#moodle-versions)
- [Companion plugin](#companion-plugin)

## With the script

One script sets up everything: a Moodle in Docker with example people and courses, and this server
connected to it. You need Docker, git and Node.js 21 or later.

```sh
scripts/setup.sh            # add --claude to connect Claude Code too
```

It uses the Moodle checkout in `../moodle` or in `MOODLE_SRC`, and downloads Moodle 5.3.2 there if it is
missing. It ends with the commands and settings for your client. Repeating it keeps what is there.
`--as` chooses whom the assistant acts as, and `--help` lists the rest. For a Moodle that you already
have:

```sh
scripts/setup.sh --url https://moodle.example.org --token-file ~/.moodle-token
```

[Below](#by-hand) is the same by hand.

## By hand

You need Node.js 21 or later and a [Moodle token](#get-a-moodle-token). The package is not on npm, so
build it:

```sh
git clone https://github.com/harshpreet931/moodle-mcp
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

### Claude Code

```sh
claude mcp add moodle -- node /path/to/moodle-mcp/dist/cli.js \
  --url https://moodle.example.org --token-file /home/me/.moodle-token
```

### Claude Desktop, Cursor and others

This goes in `claude_desktop_config.json` for Claude Desktop and in `~/.cursor/mcp.json` for Cursor.
Most other clients that start a server over stdio take the same.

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

## HTTP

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

## Companion plugin

Moodle's web services cannot create activities or questions, list roles or describe their own
functions. The small plugin in [moodle-plugin/mcpbridge](../moodle-plugin/mcpbridge/README.md) adds that.
The `authoring` tools need it; everything else works without it, except that role names other than
those already in use in a course must be given as ids with `--roles`.
