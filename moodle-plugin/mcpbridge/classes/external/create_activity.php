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
use core_external\external_single_structure;
use core_external\external_value;
use local_mcpbridge\local\activity_form;
use local_mcpbridge\local\options;
use moodle_exception;
use moodle_url;

/**
 * Creates an activity, with the checks that course/modedit.php makes.
 *
 * @package    local_mcpbridge
 * @copyright  2026 Moodle MCP Server contributors
 * @license    https://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */
class create_activity extends external_api {
    /**
     * Describes the parameters.
     *
     * @return external_function_parameters
     */
    public static function execute_parameters(): external_function_parameters {
        return new external_function_parameters([
            'courseid' => new external_value(PARAM_INT, 'Course id'),
            'sectionnum' => new external_value(PARAM_INT, 'Number of an existing course section; 0 is the general one'),
            'modname' => new external_value(PARAM_PLUGIN, 'Kind of activity, such as assign, quiz, page, url, label or forum'),
            'name' => new external_value(PARAM_RAW_TRIMMED, 'Name of the activity'),
            'intro' => new external_value(PARAM_RAW, 'Description; for a label, the text it shows', VALUE_DEFAULT, ''),
            'introformat' => new external_value(
                PARAM_INT,
                'Format of the description: 1 HTML, 0 Moodle, 2 plain text, 4 Markdown',
                VALUE_DEFAULT,
                FORMAT_HTML
            ),
            'visible' => new external_value(PARAM_BOOL, 'Whether students can see it, once its section is visible', VALUE_DEFAULT, true),
            'options' => options::parameter(),
        ]);
    }

    /**
     * Creates the activity.
     *
     * @param int $courseid
     * @param int $sectionnum
     * @param string $modname
     * @param string $name
     * @param string $intro
     * @param int $introformat
     * @param bool $visible
     * @param array[] $options
     * @return array
     */
    public static function execute(
        int $courseid,
        int $sectionnum,
        string $modname,
        string $name,
        string $intro = '',
        int $introformat = FORMAT_HTML,
        bool $visible = true,
        array $options = []
    ): array {
        $params = (object) self::validate_parameters(self::execute_parameters(), [
            'courseid' => $courseid,
            'sectionnum' => $sectionnum,
            'modname' => $modname,
            'name' => $name,
            'intro' => $intro,
            'introformat' => $introformat,
            'visible' => $visible,
            'options' => $options,
        ]);
        $context = context_course::instance($params->courseid);
        self::validate_context($context);
        require_capability('moodle/course:manageactivities', $context);

        self::require_known_module($params->modname);
        $course = get_course($params->courseid);
        if (!get_fast_modinfo($course)->get_section_info($params->sectionnum)) {
            // Moodle would add the missing section, which hides mistakes.
            throw new moodle_exception('unknownsection', 'local_mcpbridge', '', $params->sectionnum);
        }
        if ($params->sectionnum !== 0 && !plugin_supports('mod', $params->modname, FEATURE_CAN_DISPLAY, true)) {
            // Moodle only fails with a message for programmers.
            throw new moodle_exception('onlysectionzero', 'local_mcpbridge', '', $params->modname);
        }
        $values = options::by_name($params->options);
        $form = activity_form::for_new($course, $params->sectionnum, $params->modname, $values);
        if ($params->visible) {
            // Moodle's default: visible, unless the section is hidden.
            $params->visible = null;
        }
        $form->change($params, $values);
        $cmid = $form->save();
        // The course is read again because $course still names the course cache from before the change.
        $cm = get_fast_modinfo(get_course($course->id))->get_cm($cmid);
        // Some activities, such as labels, have no page of their own.
        $url = $cm->url ?? new moodle_url('/course/view.php', ['id' => $course->id], "module-{$cm->id}");
        return ['cmid' => $cm->id, 'instance' => $cm->instance, 'url' => $url->out(false)];
    }

    /**
     * Names the possible kinds of activity, where Moodle would only say that a record is missing.
     *
     * @param string $modname
     */
    private static function require_known_module(string $modname): void {
        global $DB;
        $known = $DB->get_records_menu('modules', ['visible' => 1], 'name', 'id, name');
        if (!in_array($modname, $known, true)) {
            $problem = "\"{$modname}\". Expected one of: " . implode(', ', $known);
            throw new moodle_exception('invalidmodulename', 'error', '', $problem);
        }
    }

    /**
     * Describes the result.
     *
     * @return external_single_structure
     */
    public static function execute_returns(): external_single_structure {
        return new external_single_structure([
            'cmid' => new external_value(PARAM_INT, 'Course module id'),
            'instance' => new external_value(PARAM_INT, 'Id within its kind of activity'),
            'url' => new external_value(PARAM_URL, 'Where people see it'),
        ]);
    }
}
