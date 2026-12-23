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

use core_external\external_multiple_structure;
use core_external\external_single_structure;
use core_external\external_value;
use moodle_exception;

/**
 * The options parameter shared by the functions that create and update activities.
 *
 * @package    local_mcpbridge
 * @copyright  2026 Moodle MCP Server contributors
 * @license    https://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */
class options {
    /**
     * Describes the parameter.
     *
     * @return external_multiple_structure
     */
    public static function parameter(): external_multiple_structure {
        return new external_multiple_structure(
            new external_single_structure([
                'name' => new external_value(PARAM_RAW_TRIMMED, 'Name of a field in the activity\'s settings form'),
                'value' => new external_value(
                    PARAM_RAW,
                    'Unix time for dates (0 for none), seconds for durations, 1 or 0 for checkboxes, '
                        . 'a draft item id for files, a comma-separated list for multiple choices'
                ),
            ]),
            'Other settings of the activity, such as duedate, grade, page or option[0]. '
                . 'get_activity_settings lists them for an existing activity; an unknown name is refused with the full list',
            VALUE_DEFAULT,
            []
        );
    }

    /**
     * Turns the parameter into values by name.
     *
     * @param array[] $options
     * @return string[]
     */
    public static function by_name(array $options): array {
        $values = [];
        foreach ($options as ['name' => $name, 'value' => $value]) {
            if (isset($values[$name])) {
                throw new moodle_exception('duplicateoption', 'local_mcpbridge', '', $name);
            }
            $values[$name] = $value;
        }
        return $values;
    }
}
