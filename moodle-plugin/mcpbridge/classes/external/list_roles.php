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

use context_course;
use context_system;
use core_external\external_api;
use core_external\external_function_parameters;
use core_external\external_multiple_structure;
use core_external\external_single_structure;
use core_external\external_value;

/**
 * Lists roles, with the check that admin/roles/assign.php makes.
 *
 * @package    local_mcpbridge
 * @copyright  2026 Moodle MCP Server contributors
 * @license    https://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */
class list_roles extends external_api {
    /**
     * Describes the parameters.
     *
     * @return external_function_parameters
     */
    public static function execute_parameters(): external_function_parameters {
        return new external_function_parameters([
            'courseid' => new external_value(PARAM_INT, 'Course to look at; 0 for the whole site', VALUE_DEFAULT, 0),
        ]);
    }

    /**
     * Lists all roles as they are named in the course or site.
     *
     * @param int $courseid
     * @return array
     */
    public static function execute(int $courseid = 0): array {
        ['courseid' => $courseid] = self::validate_parameters(self::execute_parameters(), ['courseid' => $courseid]);
        $context = $courseid ? context_course::instance($courseid) : context_system::instance();
        self::validate_context($context);
        require_capability('moodle/role:assign', $context);

        $assignable = get_assignable_roles($context);
        $roles = [];
        foreach (role_fix_names(get_all_roles($context), $context) as $role) {
            $roles[] = [
                'id' => $role->id,
                'shortname' => $role->shortname,
                'name' => $role->localname,
                'assignable' => isset($assignable[$role->id]),
            ];
        }
        return $roles;
    }

    /**
     * Describes the result.
     *
     * @return external_multiple_structure
     */
    public static function execute_returns(): external_multiple_structure {
        return new external_multiple_structure(new external_single_structure([
            'id' => new external_value(PARAM_INT, 'Role id'),
            'shortname' => new external_value(PARAM_RAW, 'Short name'),
            'name' => new external_value(PARAM_RAW, 'Name shown to people'),
            'assignable' => new external_value(PARAM_BOOL, 'Whether the caller may assign this role here'),
        ]));
    }
}
