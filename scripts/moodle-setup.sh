#!/bin/sh
# Installs Moodle in the dev containers (first run only), seeds it, and refreshes the raw catalogue.
# Expects a Moodle checkout with composer dependencies at ../moodle, or set MOODLE_SRC.
set -eu
cd "$(dirname "$0")/.."
dc="docker compose -f docker/compose.yml"
$dc up -d --wait
if ! $dc exec -T db psql -U moodle -tAc "select 1 from pg_tables where tablename = 'mdl_config'" | grep -q 1; then
  $dc exec -T -u www-data web php admin/cli/install_database.php --agree-license \
    --adminpass='Admin123!' --adminemail=admin@example.com --fullname='Moodle MCP Dev' --shortname=mcpdev
else
  # For a newer version of our plugin or of Moodle; does nothing otherwise.
  $dc exec -T -u www-data web php admin/cli/upgrade.php --non-interactive
fi
$dc exec -T -u www-data web php < docker/seed.php > docker/manifest.json
$dc exec -T -u www-data web php < docker/export-functions.php > catalog/raw.json
echo "Ready. Tokens and ids are in docker/manifest.json"
