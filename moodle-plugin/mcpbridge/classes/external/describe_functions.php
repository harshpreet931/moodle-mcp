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

namespace local_mcpbridge\external;

use context_system;
use core_external\external_api;
use core_external\external_function_parameters;
use core_external\external_multiple_structure;
use core_external\external_single_structure;
use core_external\external_value;
use local_mcpbridge\local\function_describer;
use Throwable;

/**
 * Describes external functions: schemas only, so any logged-in user may ask.
 *
 * @package    local_mcpbridge
 * @copyright  2026 Moodle MCP Server contributors
 * @license    https://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */
class describe_functions extends external_api {
    /**
     * Describes the parameters.
     *
     * @return external_function_parameters
     */
    public static function execute_parameters(): external_function_parameters {
        return new external_function_parameters([
            'names' => new external_multiple_structure(
                new external_value(PARAM_ALPHANUMEXT, 'Function name'),
                'Functions to describe'
            ),
        ]);
    }

    /**
     * Describes the functions that exist and can be described; others are left out.
     *
     * @param string[] $names
     * @return array
     */
    public static function execute(array $names): array {
        global $DB;
        ['names' => $names] = self::validate_parameters(self::execute_parameters(), ['names' => $names]);
        self::validate_context(context_system::instance());

        $functions = [];
        foreach ($DB->get_records_list('external_functions', 'name', $names, 'name') as $record) {
            try {
                $functions[] = function_describer::describe_function($record);
            } catch (Throwable $e) {
                // One broken plugin must not hide the functions of all others.
                debugging("Cannot describe {$record->name}: {$e->getMessage()}", DEBUG_DEVELOPER);
            }
        }
        return ['json' => json_encode($functions, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR)];
    }

    /**
     * Describes the result.
     *
     * @return external_single_structure
     */
    public static function execute_returns(): external_single_structure {
        return new external_single_structure([
            'json' => new external_value(PARAM_RAW, 'JSON list with one description per known function; unknown names are absent'),
        ]);
    }
}
