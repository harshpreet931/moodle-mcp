<?php
// This file is part of Moodle - https://moodle.org/
//
// Moodle is free software: you can redistribute it and/or modify
// it under the terms of the GNU General Public License as published by
// the Free Software Foundation, either version 3 of the License, or
// (at your option) any later version.
//
// Moodle is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
// GNU General Public License for more details.
//
// You should have received a copy of the GNU General Public License
// along with Moodle.  If not, see <https://www.gnu.org/licenses/>.

namespace local_mcpbridge\local;

use coding_exception;
use core_external\external_api;
use core_external\external_description;
use core_external\external_multiple_structure;
use core_external\external_single_structure;
use core_external\external_value;
use stdClass;

/**
 * Turns an external function's description into plain data.
 *
 * The result is the same as that of docker/export-functions.php in the MCP server, which has to
 * work on sites without this plugin and so carries its own copy. A contract test compares the two.
 *
 * @package    local_mcpbridge
 * @copyright  2026 Moodle MCP Server contributors
 * @license    https://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */
class function_describer {
    /**
     * Describes one function.
     *
     * @param stdClass $record a row of external_functions
     * @return array
     */
    public static function describe_function(stdClass $record): array {
        $info = external_api::external_function_info($record);
        return [
            'name' => $info->name,
            'component' => $record->component,
            'description' => $info->description ?? '',
            'type' => $info->type ?? null,
            'ajax' => (bool) ($info->allowed_from_ajax ?? false),
            'loginrequired' => (bool) ($info->loginrequired ?? true),
            'readonlysession' => (bool) ($info->readonlysession ?? false),
            'deprecated' => (bool) ($info->deprecated ?? false),
            'capabilities' => self::split((string) $record->capabilities),
            'services' => self::split((string) $record->services),
            'parameters' => self::describe($info->parameters_desc),
            'returns' => self::describe($info->returns_desc),
        ];
    }

    /**
     * Describes one node of a parameter or result tree.
     *
     * @param external_description|null $node null when the function returns nothing
     * @return array|null
     */
    private static function describe(?external_description $node): ?array {
        if ($node === null) {
            return null;
        }
        $common = ['desc' => (string) $node->desc, 'required' => $node->required];
        if ($node->required === VALUE_DEFAULT) {
            $common['default'] = $node->default;
        }
        $common['nullable'] = (bool) ($node->allownull ?? false);
        if ($node instanceof external_value) {
            return $common + ['kind' => 'value', 'type' => $node->type];
        }
        if ($node instanceof external_multiple_structure) {
            return $common + ['kind' => 'list', 'content' => self::describe($node->content)];
        }
        if ($node instanceof external_single_structure) {
            $keys = array_map(fn($child) => self::describe($child), $node->keys);
            return $common + ['kind' => 'object', 'keys' => (object) $keys];
        }
        throw new coding_exception('Unknown description class ' . get_class($node));
    }

    /**
     * Splits a comma-separated column.
     *
     * @param string $list
     * @return string[]
     */
    private static function split(string $list): array {
        return array_values(array_filter(array_map('trim', explode(',', $list))));
    }
}
