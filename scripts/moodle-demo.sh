#!/bin/sh
# Fills the dev site with a small school for trying the server by hand; see docker/demo.php.
# Safe to repeat. With --fresh it first deletes the demo content and builds it again with today's dates.
set -eu
cd "$(dirname "$0")/.."
key=docker/demo-manifest.json
trap 'rm -f "$key.tmp"' EXIT
docker compose -f docker/compose.yml exec -T -u www-data web php -- "$@" < docker/demo.php > "$key.tmp"
mv "$key.tmp" "$key"
echo "Ready. People, tokens and expected answers are in $key"
