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
use core_question\category_manager;
use core_question\local\bank\helper as bank_helper;
use moodle_exception;
use qformat_default;
use stdClass;

/**
 * Imports questions, with the checks that question/bank/importquestions/import.php makes.
 *
 * @package    local_mcpbridge
 * @copyright  2026 Moodle MCP Server contributors
 * @license    https://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */
class import_questions extends external_api {
    /** Largest import accepted, in bytes. */
    private const MAX_BYTES = 1048576;

    /**
     * Describes the parameters.
     *
     * @return external_function_parameters
     */
    public static function execute_parameters(): external_function_parameters {
        return new external_function_parameters([
            'cmid' => new external_value(PARAM_INT, 'Course module id of a quiz or question bank'),
            'format' => new external_value(PARAM_ALPHA, 'gift or xml (Moodle XML)'),
            'content' => new external_value(PARAM_RAW, 'The questions, at most 1 MiB. Categories named in it are ignored'),
            'categoryname' => new external_value(
                PARAM_TEXT,
                'Question category to import into, created if missing; empty for the default category',
                VALUE_DEFAULT,
                ''
            ),
        ]);
    }

    /**
     * Imports all questions or, if any of them has an error, none.
     *
     * @param int $cmid
     * @param string $format
     * @param string $content
     * @param string $categoryname
     * @return array
     */
    public static function execute(int $cmid, string $format, string $content, string $categoryname = ''): array {
        global $CFG, $DB;
        [
            'cmid' => $cmid,
            'format' => $format,
            'content' => $content,
            'categoryname' => $categoryname,
        ] = self::validate_parameters(self::execute_parameters(), [
            'cmid' => $cmid,
            'format' => $format,
            'content' => $content,
            'categoryname' => $categoryname,
        ]);
        require_once($CFG->dirroot . '/question/editlib.php');
        require_once($CFG->dirroot . '/question/format.php');

        [$course, $cm] = get_course_and_cm_from_cmid($cmid);
        $context = context_module::instance($cm->id);
        self::validate_context($context);
        bank_helper::require_plugin_enabled('qbank_importquestions');
        require_capability('moodle/question:add', $context);
        if (!in_array($cm->modname, ['quiz', 'qbank'], true)) {
            throw new moodle_exception('notaquestionbank', 'local_mcpbridge');
        }
        if (!in_array($format, ['gift', 'xml'], true)) {
            throw new moodle_exception('formatnotfound', 'question', '', $format);
        }
        if (strlen($content) > self::MAX_BYTES) {
            throw new moodle_exception('contenttoolarge', 'local_mcpbridge', '', self::MAX_BYTES);
        }

        $transaction = $DB->start_delegated_transaction();
        $category = self::category($context, trim($categoryname));
        [$ids, $notices] = self::import($format, $content, $category, $context, $course);
        \core\event\questions_imported::create([
            'contextid' => $context->id,
            'other' => ['format' => $format, 'categoryid' => $category->id],
        ])->trigger();
        $transaction->allow_commit();

        $names = $DB->get_records_list('question', 'id', $ids, '', 'id, name, qtype');
        return [
            'categoryid' => $category->id,
            'questions' => array_map(fn($id) => (array) $names[$id], $ids),
            'notices' => $notices,
        ];
    }

    /**
     * Finds the category to import into, or creates it.
     *
     * @param context_module $context
     * @param string $name empty for the default category
     * @return stdClass
     */
    private static function category(context_module $context, string $name): stdClass {
        global $DB;
        // Moodle 4.5 cannot create the default category in the same call that looks for it.
        $default = question_get_default_category($context->id, true) ?: question_make_default_categories([$context]);
        if ($name === '') {
            return $default;
        }
        $existing = $DB->get_records('question_categories', ['contextid' => $context->id, 'name' => $name], 'id', '*', 0, 1);
        if ($existing) {
            return reset($existing);
        }
        $top = question_get_top_category($context->id, true);
        $id = (new category_manager())->add_category("{$top->id},{$context->id}", $name, '');
        return $DB->get_record('question_categories', ['id' => $id], '*', MUST_EXIST);
    }

    /**
     * Runs Moodle's importer.
     *
     * @param string $format
     * @param string $content
     * @param stdClass $category
     * @param context_module $context
     * @param stdClass $course
     * @return array ids of the new questions, and what the importer had to say
     */
    private static function import(
        string $format,
        string $content,
        stdClass $category,
        context_module $context,
        stdClass $course
    ): array {
        global $CFG;
        require_once("{$CFG->dirroot}/question/format/{$format}/format.php");
        $file = make_request_directory() . '/questions.txt';
        file_put_contents($file, $content);

        $classname = "qformat_{$format}";
        /** @var qformat_default $importer */
        $importer = new $classname();
        $importer->setCategory($category);
        $importer->setContexts([$context]);
        $importer->setCourse($course);
        $importer->setFilename($file);
        $importer->setRealfilename('questions.txt');
        $importer->setMatchgrades('error');
        $importer->setCatfromfile(false);
        $importer->setContextfromfile(false);
        $importer->setStoponerror(true);
        $importer->set_display_progress(false);

        // The importer prints its errors as HTML.
        ob_start();
        try {
            $done = $importer->importpreprocess() && $importer->importprocess() && $importer->importpostprocess();
        } finally {
            $notices = self::notices(ob_get_clean());
        }
        if (!$done || !$importer->questionids) {
            throw new moodle_exception('importfailed', 'local_mcpbridge', '', $notices);
        }
        return [$importer->questionids, $notices];
    }

    /**
     * What the importer printed, without the parts that only make sense on its page.
     *
     * @param string $html
     * @return string
     */
    private static function notices(string $html): string {
        $flat = fn(string $text): string => trim(preg_replace('/\s+/', ' ', html_to_text($text, 0, false)));
        $chrome = [get_string('importparseerror', 'question'), get_string('dismissnotification')];
        return trim(str_replace(array_map($flat, $chrome), '', $flat($html)));
    }

    /**
     * Describes the result.
     *
     * @return external_single_structure
     */
    public static function execute_returns(): external_single_structure {
        return new external_single_structure([
            'categoryid' => new external_value(PARAM_INT, 'Category the questions are in'),
            'questions' => new external_multiple_structure(new external_single_structure([
                'id' => new external_value(PARAM_INT, 'Question id'),
                'name' => new external_value(PARAM_RAW, 'Question name'),
                'qtype' => new external_value(PARAM_PLUGIN, 'Question type'),
            ])),
            'notices' => new external_value(PARAM_RAW, 'Remarks of the importer. Not empty: questions after the last one listed may be missing'),
        ]);
    }
}
