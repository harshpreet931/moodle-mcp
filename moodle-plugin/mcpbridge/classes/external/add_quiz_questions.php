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
use core_external\external_multiple_structure;
use core_external\external_single_structure;
use core_external\external_value;
use core_question\local\bank\question_edit_contexts;
use mod_quiz\quiz_settings;
use moodle_exception;

/**
 * Adds questions to a quiz, with the checks that mod/quiz/edit.php makes.
 *
 * @package    local_mcpbridge
 * @copyright  2026 Moodle MCP Server contributors
 * @license    https://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */
class add_quiz_questions extends external_api {
    /**
     * Describes the parameters.
     *
     * @return external_function_parameters
     */
    public static function execute_parameters(): external_function_parameters {
        return new external_function_parameters([
            'cmid' => new external_value(PARAM_INT, 'Course module id of the quiz'),
            'questionids' => new external_multiple_structure(new external_value(PARAM_INT, 'Question id'), 'Questions, in order'),
            'page' => new external_value(PARAM_INT, 'Quiz page to add to; 0 for the end of the quiz', VALUE_DEFAULT, 0),
            'maxmark' => new external_value(
                PARAM_FLOAT,
                'Mark for each question; each question\'s own default mark if omitted',
                VALUE_DEFAULT,
                null,
                NULL_ALLOWED
            ),
        ]);
    }

    /**
     * Adds the questions that the quiz does not have yet.
     *
     * @param int $cmid
     * @param int[] $questionids
     * @param int $page
     * @param float|null $maxmark
     * @return array
     */
    public static function execute(int $cmid, array $questionids, int $page = 0, ?float $maxmark = null): array {
        global $CFG, $DB;
        [
            'cmid' => $cmid,
            'questionids' => $questionids,
            'page' => $page,
            'maxmark' => $maxmark,
        ] = self::validate_parameters(self::execute_parameters(), [
            'cmid' => $cmid,
            'questionids' => $questionids,
            'page' => $page,
            'maxmark' => $maxmark,
        ]);
        require_once($CFG->dirroot . '/mod/quiz/locallib.php');
        require_once($CFG->dirroot . '/question/editlib.php');
        if ($page < 0 || $maxmark < 0) {
            throw new \invalid_parameter_exception('page and maxmark must not be negative');
        }

        [, $cm] = get_course_and_cm_from_cmid($cmid);
        $context = context_module::instance($cm->id);
        self::validate_context($context);
        if ($cm->modname !== 'quiz') {
            throw new moodle_exception('notaquiz', 'local_mcpbridge');
        }
        (new question_edit_contexts($context))->require_one_edit_tab_cap('editq');
        require_capability('mod/quiz:manage', $context);
        $quizobj = quiz_settings::create($cm->instance);
        $quizobj->get_structure()->check_can_be_edited();

        $known = $DB->get_records_list('question', 'id', $questionids, '', 'id');
        if ($unknown = array_diff($questionids, array_keys($known))) {
            throw new moodle_exception('unknownquestions', 'local_mcpbridge', '', implode(', ', $unknown));
        }

        $quiz = $quizobj->get_quiz();
        $added = [];
        $alreadypresent = [];
        $transaction = $DB->start_delegated_transaction();
        foreach ($questionids as $questionid) {
            quiz_require_question_use($questionid);
            if ($DB->get_field('question', 'parent', ['id' => $questionid])) {
                throw new moodle_exception('notatoplevelquestion', 'local_mcpbridge', '', $questionid);
            }
            if (quiz_add_quiz_question($questionid, $quiz, $page, $maxmark) === false) {
                $alreadypresent[] = $questionid;
            } else {
                $added[] = $questionid;
            }
        }
        quiz_delete_previews($quiz);
        $quizobj->get_grade_calculator()->recompute_quiz_sumgrades();
        $transaction->allow_commit();
        return ['added' => $added, 'alreadypresent' => $alreadypresent];
    }

    /**
     * Describes the result.
     *
     * @return external_single_structure
     */
    public static function execute_returns(): external_single_structure {
        return new external_single_structure([
            'added' => new external_multiple_structure(new external_value(PARAM_INT, 'Question id')),
            'alreadypresent' => new external_multiple_structure(
                new external_value(PARAM_INT, 'Question id'),
                'Questions the quiz already had, left as they were'
            ),
        ]);
    }
}
