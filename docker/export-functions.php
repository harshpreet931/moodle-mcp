<?php
// SPDX-License-Identifier: GPL-3.0-or-later
// Dumps every external function registered on this site, with full parameter and
// return descriptions, as JSON on stdout.
// Usage: php export-functions.php (inside the web container)
define('CLI_SCRIPT', true);
require('/var/www/html/config.php');

use core_external\external_api;
use core_external\external_multiple_structure;
use core_external\external_single_structure;
use core_external\external_value;

function describe($d): ?array {
    if ($d === null) {
        return null;
    }
    $out = ['desc' => (string) $d->desc, 'required' => $d->required];
    if ($d->required === VALUE_DEFAULT) {
        $out['default'] = $d->default;
    }
    $out['nullable'] = (bool) ($d->allownull ?? false);
    if ($d instanceof external_value) {
        return $out + ['kind' => 'value', 'type' => $d->type];
    }
    if ($d instanceof external_multiple_structure) {
        return $out + ['kind' => 'list', 'content' => describe($d->content)];
    }
    if ($d instanceof external_single_structure) {
        return $out + ['kind' => 'object', 'keys' => (object) array_map('describe', $d->keys)];
    }
    throw new coding_exception('Unknown description class ' . get_class($d));
}

$functions = [];
$errors = [];
foreach ($DB->get_records('external_functions', null, 'name') as $record) {
    try {
        $info = external_api::external_function_info($record);
        $functions[] = [
            'name' => $info->name,
            'component' => $record->component,
            'description' => $info->description ?? '',
            'type' => $info->type ?? null,
            'ajax' => (bool) ($info->allowed_from_ajax ?? false),
            'loginrequired' => (bool) ($info->loginrequired ?? true),
            'readonlysession' => (bool) ($info->readonlysession ?? false),
            'deprecated' => (bool) ($info->deprecated ?? false),
            'capabilities' => array_values(array_filter(array_map('trim', explode(',', (string) $record->capabilities)))),
            'services' => array_values(array_filter(explode(',', (string) $record->services))),
            'parameters' => describe($info->parameters_desc),
            'returns' => describe($info->returns_desc),
        ];
    } catch (Throwable $e) {
        $errors[] = ['name' => $record->name, 'error' => $e->getMessage()];
    }
}
echo json_encode(
    ['release' => $CFG->release, 'version' => $CFG->version, 'functions' => $functions, 'errors' => $errors],
    JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR
), "\n";
