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

use context_module;
use core_external\external_api;
use core_external\external_function_parameters;
use core_external\external_single_structure;
use core_external\external_value;
use local_mcpbridge\local\activity_form;
use local_mcpbridge\local\options;

/**
 * Changes settings of an activity, with the checks that course/modedit.php makes.
 *
 * @package    local_mcpbridge
 * @copyright  2026 Moodle MCP Server contributors
 * @license    https://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */
class update_activity extends external_api {
    /**
     * Describes the parameters.
     *
     * @return external_function_parameters
     */
    public static function execute_parameters(): external_function_parameters {
        return new external_function_parameters([
            'cmid' => new external_value(PARAM_INT, 'Course module id'),
            'name' => new external_value(PARAM_RAW_TRIMMED, 'New name; omit to keep', VALUE_DEFAULT, null, NULL_ALLOWED),
            'intro' => new external_value(PARAM_RAW, 'New description; omit to keep', VALUE_DEFAULT, null, NULL_ALLOWED),
            'introformat' => new external_value(
                PARAM_INT,
                'Format of the description: 1 HTML, 0 Moodle, 2 plain text, 4 Markdown; omit to keep',
                VALUE_DEFAULT,
                null,
                NULL_ALLOWED
            ),
            'visible' => new external_value(
                PARAM_BOOL,
                'Whether students can see it; omit to keep',
                VALUE_DEFAULT,
                null,
                NULL_ALLOWED
            ),
            'options' => options::parameter(),
        ]);
    }

    /**
     * Changes what is given and keeps everything else.
     *
     * @param int $cmid
     * @param string|null $name
     * @param string|null $intro
     * @param int|null $introformat
     * @param bool|null $visible
     * @param array[] $options
     * @return array
     */
    public static function execute(
        int $cmid,
        ?string $name = null,
        ?string $intro = null,
        ?int $introformat = null,
        ?bool $visible = null,
        array $options = []
    ): array {
        $params = (object) self::validate_parameters(self::execute_parameters(), [
            'cmid' => $cmid,
            'name' => $name,
            'intro' => $intro,
            'introformat' => $introformat,
            'visible' => $visible,
            'options' => $options,
        ]);
        [$course, $cm] = get_course_and_cm_from_cmid($params->cmid);
        $context = context_module::instance($cm->id);
        self::validate_context($context);
        require_capability('moodle/course:manageactivities', $context);

        $values = options::by_name($params->options);
        $form = activity_form::for_existing($cm, $course, $values);
        $form->change($params, $values);
        return ['cmid' => $form->save()];
    }

    /**
     * Describes the result.
     *
     * @return external_single_structure
     */
    public static function execute_returns(): external_single_structure {
        return new external_single_structure([
            'cmid' => new external_value(PARAM_INT, 'Course module id of the activity that was changed'),
        ]);
    }
}
