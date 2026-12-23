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

use moodle_exception;
use stdClass;

/**
 * Finds changes of settings that delete what students have done.
 *
 * Moodle's own forms save these without a word, or after a warning that only a browser shows.
 *
 * @package    local_mcpbridge
 * @copyright  2026 Moodle MCP Server contributors
 * @license    https://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */
class student_work {
    /**
     * Refuses to go on if saving the settings would delete answers, attempts or grades.
     *
     * @param stdClass $cm
     * @param stdClass $current settings before the change
     * @param stdClass $submitted settings after it
     * @param string[] $changed names of the options given by the caller
     */
    public static function require_kept(stdClass $cm, stdClass $current, stdClass $submitted, array $changed): void {
        $loses = match ($cm->modname) {
            'choice' => self::removes_chosen_option($cm, $submitted),
            'scorm' => in_array('packagefile', $changed, true) && self::exists('scorm_attempt', ['scormid' => $cm->instance]),
            'lti' => self::stops_taking_grades($cm, $current, $submitted),
            default => false,
        };
        if ($loses) {
            throw new moodle_exception('losesstudentwork', 'local_mcpbridge');
        }
    }

    /**
     * Whether an option that somebody has chosen was emptied. Saving that deletes the answers.
     *
     * @param stdClass $cm
     * @param stdClass $submitted
     * @return bool
     */
    private static function removes_chosen_option(stdClass $cm, stdClass $submitted): bool {
        foreach ($submitted->option as $key => $text) {
            $optionid = $submitted->optionid[$key] ?? 0;
            $answers = ['choiceid' => $cm->instance, 'optionid' => $optionid];
            if ($optionid && trim($text) === '' && self::exists('choice_answers', $answers)) {
                return true;
            }
        }
        return false;
    }

    /**
     * Whether an external tool with grades stops accepting them. Saving that deletes its grade item.
     *
     * @param stdClass $cm
     * @param stdClass $current
     * @param stdClass $submitted
     * @return bool
     */
    private static function stops_taking_grades(stdClass $cm, stdClass $current, stdClass $submitted): bool {
        if (empty($current->instructorchoiceacceptgrades) || !empty($submitted->instructorchoiceacceptgrades)) {
            return false;
        }
        $item = \grade_item::fetch(['itemtype' => 'mod', 'itemmodule' => 'lti', 'iteminstance' => $cm->instance]);
        return $item && $item->has_grades();
    }

    /**
     * Whether there is such a record.
     *
     * @param string $table
     * @param array $conditions
     * @return bool
     */
    private static function exists(string $table, array $conditions): bool {
        global $DB;
        return $DB->record_exists($table, $conditions);
    }
}
