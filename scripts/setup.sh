#!/bin/sh
# Sets up everything from nothing: a local Moodle in Docker with example people and courses, and this
# MCP server connected to it. Safe to repeat: whatever is already there is kept.
set -eu

usage() {
  cat <<'EOF'
Usage: scripts/setup.sh [options]

Without options: starts a local Moodle, fills it with a small example school, builds the MCP server
and checks that the two can talk.

  --as NAME            Whom the assistant acts as on the local Moodle (default: ingrid.solberg, a
                       teacher). A student: amara.okafor. The administrator: admin.
  --no-demo            Leave out the example school. The assistant is then teacher1.
  --claude             Also add the server to Claude Code, for all your projects.
  --url URL --token-file FILE
                       Use a Moodle that you already have. Docker is not needed.
  --help

Environment: MOODLE_PORT (8420), MOODLE_SRC (../moodle, downloaded if missing), MOODLE_VERSION (v5.3.2)
EOF
}

say() { printf '\n==> %s\n' "$*"; }
fail() { printf '\nSetup stopped: %s\n' "$*" >&2; exit 1; }

person='' demo=yes claude=no url='' token_file=''
while [ $# -gt 0 ]; do
  case $1 in
    --as | --url | --token-file)
      [ $# -ge 2 ] || fail "$1 needs a value. See --help."
      case $1 in
        --as) person=$2 ;;
        --url) url=$2 ;;
        --token-file) token_file=$2 ;;
      esac
      shift
      ;;
    --no-demo) demo=no ;;
    --claude) claude=yes ;;
    --help | -h) usage; exit 0 ;;
    *) usage >&2; fail "unknown option $1" ;;
  esac
  shift
done
if [ -n "$url$token_file" ]; then
  [ -n "$url" ] && [ -n "$token_file" ] || fail '--url and --token-file go together.'
  [ -z "$person" ] || fail '--as is for the local Moodle only: the token decides who the assistant is.'
  [ -s "$token_file" ] || fail "there is no token in $token_file."
  token_file=$(cd "$(dirname "$token_file")" && pwd)/$(basename "$token_file")
fi

cd "$(dirname "$0")/.."
root=$(pwd)

# --- Node.js: the one on the PATH, or else the newest that nvm has installed.
is_new_enough() { "$1" -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 21 ? 0 : 1)' 2>/dev/null; }
node=$(command -v node || true)
if [ -z "$node" ] || ! is_new_enough "$node"; then
  node=''
  for each in "${NVM_DIR:-$HOME/.nvm}"/versions/node/*/bin/node; do
    if [ -x "$each" ] && is_new_enough "$each"; then node=$each; fi
  done
fi
[ -n "$node" ] || fail 'Node.js 21 or later is needed. Get it from https://nodejs.org or with "nvm install 24".'
PATH=$(dirname "$node"):$PATH
export PATH

# --- The local Moodle
if [ -z "$url" ]; then
  command -v docker >/dev/null || fail 'Docker is needed for the local Moodle: https://docs.docker.com/get-docker/'
  docker info >/dev/null 2>&1 || fail 'Docker is installed but not running. Start it and try again.'

  # Absolute, because compose would read a relative path from its own directory.
  source=${MOODLE_SRC:-$(dirname "$root")/moodle}
  if [ ! -e "$source" ]; then
    command -v git >/dev/null || fail 'git is needed to download Moodle.'
    say "Downloading Moodle ${MOODLE_VERSION:=v5.3.2} to $source"
    git -c advice.detachedHead=false clone --depth 1 --branch "$MOODLE_VERSION" \
      https://github.com/moodle/moodle.git "$source"
  fi
  MOODLE_SRC=$(cd "$source" && pwd)
  export MOODLE_SRC
  [ -f "$MOODLE_SRC/admin/cli/install_database.php" ] || [ -f "$MOODLE_SRC/public/version.php" ] ||
    fail "$MOODLE_SRC is not a Moodle checkout. Set MOODLE_SRC to another place."
  if [ ! -f "$MOODLE_SRC/vendor/autoload.php" ]; then
    say "Installing Moodle's PHP packages"
    docker run --rm --user "$(id -u):$(id -g)" -e COMPOSER_HOME=/tmp -v "$MOODLE_SRC:/app" composer:2 \
      install --no-dev --classmap-authoritative --ignore-platform-reqs --no-interaction --no-progress
  fi

  say 'Starting Moodle (the first time takes a few minutes)'
  scripts/moodle-setup.sh
  key=docker/manifest.json
  if [ "$demo" = yes ]; then
    say 'Adding the example school'
    scripts/moodle-demo.sh
    key=docker/demo-manifest.json
  fi

  url=http://localhost:${MOODLE_PORT:-8420}
  if [ -z "$person" ]; then
    if [ "$demo" = yes ]; then person=ingrid.solberg; else person=teacher1; fi
  fi
  token_file=$root/docker/token
  # The two answer keys hold their tokens in different places.
  (umask 077 && "$node" -e '
    const [key, person] = process.argv.slice(1);
    const { tokens, people } = JSON.parse(require("node:fs").readFileSync(key, "utf8"));
    const token = people?.[person]?.token ?? tokens?.[person];
    if (typeof token !== "string") process.exit(1);
    process.stdout.write(token);
  ' "$key" "$person" >"$token_file.tmp") || {
    rm -f "$token_file.tmp"
    fail "there is nobody called \"$person\" with a token. $key lists the people."
  }
  mv "$token_file.tmp" "$token_file"
fi

# --- The MCP server
say 'Building the MCP server'
npm ci --no-audit --no-fund
npm run build
say 'Checking the connection'
"$node" dist/cli.js doctor --url "$url" --token-file "$token_file"

quote() { printf "'%s'" "$(printf %s "$1" | sed "s/'/'\\\\''/g")"; }
command="claude mcp add --scope user moodle -- $(quote "$node") $(quote "$root/dist/cli.js") --url $(quote "$url") --token-file $(quote "$token_file")"
if [ "$claude" = yes ]; then
  say 'Adding the server to Claude Code'
  if ! command -v claude >/dev/null; then
    echo 'Claude Code is not installed. Later, run the command below.'
  elif claude mcp get moodle >/dev/null 2>&1; then
    echo 'Claude Code already has a server called "moodle", which was left as it is.'
    echo 'To replace it, run "claude mcp remove moodle" and then the command below.'
  else
    claude mcp add --scope user moodle -- "$node" "$root/dist/cli.js" --url "$url" --token-file "$token_file"
  fi
fi

say 'Done'
if [ -n "$person" ]; then
  cat <<EOF
Moodle       $url
             Log in as admin with the password Admin123!
The assistant is $person. Choose someone else with --as.
Stop Moodle  npm run moodle:down      Start it again  npm run moodle:up
EOF
fi
cat <<EOF

Connect Claude Code:
  $command

Connect Claude Desktop, Cursor and others with this in their configuration:
$("$node" -e '
  const [command, cli, url, token] = process.argv.slice(1);
  const env = { MOODLE_URL: url, MOODLE_TOKEN_FILE: token };
  console.log(JSON.stringify({ mcpServers: { moodle: { command, args: [cli], env } } }, null, 2));
' "$node" "$root/dist/cli.js" "$url" "$token_file")

The assistant can only read. To let it make changes, add: --access write
EOF
