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

use cm_info;
use moodle_exception;
use moodle_url;
use moodleform_mod;
use stdClass;

defined('MOODLE_INTERNAL') || die();

global $CFG;
require_once($CFG->dirroot . '/course/modlib.php');
require_once($CFG->libdir . '/filelib.php');
require_once($CFG->libdir . '/gradelib.php');
require_once($CFG->libdir . '/completionlib.php');
require_once($CFG->libdir . '/plagiarismlib.php');

/**
 * Creates and updates activities by filling in the activity's own settings form.
 *
 * The form is the only place where a module's defaults, its checks and the way it packs its
 * settings all come together. So this does what course/modedit.php and a browser do: show the form
 * with the current values, change some of them, and submit all of it.
 *
 * @package    local_mcpbridge
 * @copyright  2026 Moodle MCP Server contributors
 * @license    https://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */
class activity_form {
    /** @var form_fields what will be submitted */
    private form_fields $fields;

    /** @var string[] names of the options asked for */
    private array $changed = [];

    /** @var int[] times asked for, by field */
    private array $times = [];

    /**
     * Prepares a form.
     *
     * @param stdClass $course
     * @param stdClass|null $cm null for a new activity
     * @param stdClass $data current settings
     * @param int $sectionnum
     * @param array $repeats how many times to repeat the repeatable parts of the form
     */
    private function __construct(
        private stdClass $course,
        private ?stdClass $cm,
        private stdClass $data,
        private int $sectionnum,
        array $repeats
    ) {
        global $CFG, $PAGE;
        $PAGE->set_url(new moodle_url('/course/modedit.php'));
        require_once("{$CFG->dirroot}/mod/{$data->modulename}/mod_form.php");
        $this->fields = self::with_request($repeats, function () {
            $form = $this->build();
            $html = $form->render();
            return new form_fields(self::quickform($form), $html);
        });
    }

    /**
     * Opens the form for a new activity. Checks that the user may add it.
     *
     * @param stdClass $course
     * @param int $sectionnum
     * @param string $modname
     * @param array $options what the caller wants to set, by name
     * @return self
     */
    public static function for_new(stdClass $course, int $sectionnum, string $modname, array $options): self {
        [, , , , $data] = prepare_new_moduleinfo_data($course, $modname, $sectionnum);
        $data->add = $modname;
        $data->return = 0;
        $data->beforemod = 0;
        $form = new self($course, null, $data, $sectionnum, self::repeats($options));
        // Some forms suggest dates, such as a due date in a week. A person sees them before saving; a caller does not.
        $form->fields->clear_times();
        return $form;
    }

    /**
     * Opens the form of an existing activity. Checks that the user may change it.
     *
     * @param cm_info $cminfo
     * @param stdClass $course
     * @param array $options what the caller wants to set, by name
     * @return self
     */
    public static function for_existing(cm_info $cminfo, stdClass $course, array $options = []): self {
        if ($cminfo->modname === 'subsection') {
            // Its form only redirects to that of the course section.
            throw new moodle_exception('nosettingsform', 'local_mcpbridge');
        }
        $cm = get_coursemodule_from_id('', $cminfo->id, $course->id, false, MUST_EXIST);
        [$cm, , , $data, $section] = get_moduleinfo_data($cm, $course);
        $data->update = $cm->id;
        $data->return = 0;
        return new self($course, $cm, $data, $section->section, self::repeats($options));
    }

    /**
     * Fills in the form.
     *
     * @param stdClass $changes name, intro, introformat, visible: null to keep
     * @param array $options value by name
     */
    public function change(stdClass $changes, array $options): void {
        if ($changes->name !== null) {
            $this->fields->set('name', $changes->name);
        }
        if ($changes->visible !== null) {
            $this->fields->set('visible', (string) (int) $changes->visible);
        }
        $this->fields->set_intro($changes->intro, $changes->introformat);
        foreach ($options as $name => $value) {
            $this->fields->set_option($name, $value);
        }
        self::require_valid_restrictions($options['availabilityconditionsjson'] ?? '');
        $this->changed = array_map('strval', array_keys($options));
        $this->times = array_intersect_key($options, array_flip($this->fields->time_fields()));
    }

    /**
     * Refuses access restrictions that Moodle cannot read. It would store them, or fail without saying which option is wrong.
     *
     * @param string $json as in the option availabilityconditionsjson
     */
    private static function require_valid_restrictions(string $json): void {
        if (trim($json) === '') {
            return;
        }
        try {
            new \core_availability\tree(json_decode($json));
        } catch (\Throwable $error) {
            $problem = $error instanceof \coding_exception ? $error->a : 'not valid JSON';
            throw new moodle_exception('invalidrestrictions', 'local_mcpbridge', '', $problem);
        }
    }

    /**
     * Submits the form.
     *
     * @return int course module id
     */
    public function save(): int {
        return self::with_request($this->fields->submission(), function () {
            global $DB;
            $form = $this->build();
            $submitted = $form->get_data();
            if (!$submitted) {
                throw new moodle_exception('invalidsettings', 'local_mcpbridge', '', $this->errors($form));
            }
            $this->restore_seconds($submitted);
            if (!$this->cm) {
                return add_moduleinfo($submitted, $this->course, $form)->coursemodule;
            }
            student_work::require_kept($this->cm, $this->data, $submitted, $this->changed);
            $transaction = $DB->start_delegated_transaction();
            update_moduleinfo($this->cm, $submitted, $this->course, $form);
            $transaction->allow_commit();
            return $this->cm->id;
        });
    }

    /**
     * Current settings, in the terms that change() takes.
     *
     * @return array
     */
    public function settings(): array {
        $data = self::with_request($this->fields->submission(), function () {
            $form = $this->build();
            // The form is complete only after validation; whether it passes does not matter here.
            $form->is_validated();
            return $form->get_submitted_data();
        });
        $this->restore_seconds($data);
        $intro = $data->introeditor ?? ['text' => '', 'format' => FORMAT_HTML, 'itemid' => 0];
        return [
            'cmid' => (int) $this->cm->id,
            'modname' => $this->data->modulename,
            'name' => $data->name ?? $this->cm->name,
            'intro' => file_rewrite_urls_to_pluginfile($intro['text'], $intro['itemid']),
            'introformat' => (int) $intro['format'],
            'visible' => (bool) $this->cm->visible,
            'options' => $this->fields->describe($data),
        ];
    }

    /**
     * Creates the form. It reads the request, so a submission must be in place before.
     *
     * @return moodleform_mod
     */
    private function build(): moodleform_mod {
        $class = "mod_{$this->data->modulename}_mod_form";
        $data = clone $this->data;
        $form = new $class($data, $this->sectionnum, $this->cm, $this->course);
        $form->set_data($data);
        return $form;
    }

    /**
     * Puts back what the form cannot hold: it drops the seconds of every time it shows.
     *
     * @param stdClass $submitted
     */
    private function restore_seconds(stdClass $submitted): void {
        foreach ($this->fields->time_fields() as $name) {
            $exact = (int) ($this->times[$name] ?? $this->data->$name ?? 0);
            if ($exact && !empty($submitted->$name) && $exact - $submitted->$name < MINSECS) {
                $submitted->$name = $exact;
            }
        }
    }

    /**
     * The form's complaints, each with the field it is about.
     *
     * @param moodleform_mod $form
     * @return string
     */
    private function errors(moodleform_mod $form): string {
        $errors = [];
        foreach (self::quickform($form)->_errors as $name => $message) {
            $errors[] = "{$name}: " . html_to_text($message, 0, false);
        }
        return implode(' ', $errors);
    }

    /**
     * The options that say how often parts of the form are repeated. They matter while it is built.
     *
     * @param array $options
     * @return array
     */
    private static function repeats(array $options): array {
        return array_filter($options, fn($name) => str_ends_with($name, '_repeats'), ARRAY_FILTER_USE_KEY);
    }

    /**
     * The form object inside a Moodle form, which has no public accessor.
     *
     * @param moodleform_mod $form
     * @return \MoodleQuickForm
     */
    private static function quickform(moodleform_mod $form): \MoodleQuickForm {
        return (fn() => $this->_form)->call($form);
    }

    /**
     * Runs work as if the browser had posted the given fields. Forms read nothing but the request.
     *
     * @param array $post
     * @param callable $work
     * @return mixed what the work returns
     */
    private static function with_request(array $post, callable $work): mixed {
        $saved = [$_GET, $_POST, $_REQUEST, $_FILES];
        [$_GET, $_POST, $_REQUEST, $_FILES] = [[], $post, $post, []];
        try {
            return $work();
        } finally {
            [$_GET, $_POST, $_REQUEST, $_FILES] = $saved;
        }
    }
}
