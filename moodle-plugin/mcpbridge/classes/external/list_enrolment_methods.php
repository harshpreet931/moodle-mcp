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
use core_external\external_api;
use core_external\external_function_parameters;
use core_external\external_multiple_structure;
use core_external\external_single_structure;
use core_external\external_value;

/**
 * Lists enrolment methods, with the check that enrol/instances.php makes.
 *
 * Core's own function leaves out manual enrolment and disabled methods.
 *
 * @package    local_mcpbridge
 * @copyright  2026 Moodle MCP Server contributors
 * @license    https://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */
class list_enrolment_methods extends external_api {
    /**
     * Describes the parameters.
     *
     * @return external_function_parameters
     */
    public static function execute_parameters(): external_function_parameters {
        return new external_function_parameters([
            'courseid' => new external_value(PARAM_INT, 'Course id'),
        ]);
    }

    /**
     * Lists the enrolment methods of a course.
     *
     * @param int $courseid
     * @return array
     */
    public static function execute(int $courseid): array {
        ['courseid' => $courseid] = self::validate_parameters(self::execute_parameters(), ['courseid' => $courseid]);
        $context = context_course::instance($courseid);
        self::validate_context($context);
        require_capability('moodle/course:enrolreview', $context);

        $plugins = enrol_get_plugins(true);
        $methods = [];
        foreach (enrol_get_instances($courseid, false) as $instance) {
            $plugin = $plugins[$instance->enrol] ?? null;
            $methods[] = [
                'id' => $instance->id,
                'type' => $instance->enrol,
                'name' => $plugin ? $plugin->get_instance_name($instance) : $instance->enrol,
                'enabled' => $plugin && $instance->status == ENROL_INSTANCE_ENABLED,
                'roleid' => (int) $instance->roleid,
            ];
        }
        return $methods;
    }

    /**
     * Describes the result.
     *
     * @return external_multiple_structure
     */
    public static function execute_returns(): external_multiple_structure {
        return new external_multiple_structure(new external_single_structure([
            'id' => new external_value(PARAM_INT, 'Id of this method in the course'),
            'type' => new external_value(PARAM_PLUGIN, 'Enrolment plugin, such as manual or self'),
            'name' => new external_value(PARAM_RAW, 'Name shown to people'),
            'enabled' => new external_value(PARAM_BOOL, 'Whether people can be enrolled or gain access through it now'),
            'roleid' => new external_value(PARAM_INT, 'Role given by default; 0 for none'),
        ]));
    }
}
