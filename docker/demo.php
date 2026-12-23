<?php
// SPDX-License-Identifier: GPL-3.0-or-later
// Fills the dev site with a small, believable school and prints the answer key as JSON: who is who,
// what is where, and the expected answers to everyday questions, read back from the database.
//
// Run it with `npm run moodle:demo`. What exists already is left alone, so repeating it only writes the
// answer key again. `npm run moodle:demo -- --fresh` first deletes the demo courses, cohorts, messages,
// events and reports, for when testers have changed them or the dates have grown stale.
//
// Everything goes through Moodle's own functions. Those stamp their records with the current time, so
// the one thing written directly is the time at which something in the past happened (see backdate()).
define('CLI_SCRIPT', true);
require('/var/www/html/config.php');
// Whatever Moodle prints on the way must not end up inside the JSON. Background tasks print past the buffer.
ob_start();
$CFG->mtrace_wrapper = 'progress';

require_once($CFG->libdir . '/testing/generator/lib.php');
require_once($CFG->libdir . '/completionlib.php');
require_once($CFG->libdir . '/gradelib.php');
require_once($CFG->libdir . '/filelib.php');
require_once($CFG->libdir . '/pdflib.php');
require_once($CFG->dirroot . '/course/lib.php');
require_once($CFG->dirroot . '/cohort/lib.php');
require_once($CFG->dirroot . '/group/lib.php');
require_once($CFG->dirroot . '/user/lib.php');
require_once($CFG->dirroot . '/calendar/lib.php');
require_once($CFG->dirroot . '/grade/grading/lib.php');
require_once($CFG->dirroot . '/question/format.php');
require_once($CFG->dirroot . '/question/format/gift/format.php');
foreach (['assign', 'quiz', 'workshop'] as $module) {
    require_once($CFG->dirroot . "/mod/$module/locallib.php");
}
foreach (['forum', 'glossary', 'choice', 'feedback'] as $module) {
    require_once($CFG->dirroot . "/mod/$module/lib.php");
}
require_once($CFG->dirroot . '/mod/forum/externallib.php');
require_once($CFG->dirroot . '/completion/criteria/completion_criteria_activity.php');

const PASSWORD = 'Passw0rd!';

// ---------------------------------------------------------------------------------------------------
// The school.
// ---------------------------------------------------------------------------------------------------

/** Username => first name, last name, department. */
const TEACHERS = [
    'ingrid.solberg' => ['Ingrid', 'Solberg', 'Biology'],
    'tendai.moyo' => ['Tendai', 'Moyo', 'History'],
    'siobhan.oreilly' => ['Siobhán', "O'Reilly", 'Philosophy'],
    'kenji.watanabe' => ['Kenji', 'Watanabe', 'Computing'],
];
const TUTORS = [
    'leila.haddad' => ['Leïla', 'Haddad', 'History'],
    'mateo.quispe' => ['Mateo', 'Quispe', 'Biology'],
];
const MANAGERS = ['ruth.adeyemi' => ['Ruth', 'Adeyemi', 'School office']];
const STUDENTS = [
    // Biology.
    'amara.okafor' => ['Amara', 'Okafor', 'Science'],
    'liam.murphy' => ['Liam', 'Murphy', 'Science'],
    'wei.zhang' => ['伟', '张', 'Science'],
    'sofia.rossi' => ['Sofia', 'Rossi', 'Science'],
    'youssef.elamrani' => ['Youssef', 'El Amrani', 'Science'],
    'priya.raman' => ['Priya', 'Raman', 'Science'],
    'finn.obrien' => ['Finn', "O'Brien", 'Science'],
    'maria.garcia' => ['María', 'García', 'Science'],
    'maria.garcia2' => ['María', 'García', 'Science'], // Another person with the same name.
    'olena.kovalenko' => ['Олена', 'Коваленко', 'Science'],
    'hiroshi.tanaka' => ['浩', '田中', 'Science'],
    'fatima.alzahra' => ['فاطمة', 'الزهراء', 'Science'],
    // History.
    'noah.vanderberg' => ['Noah', 'van der Berg', 'Humanities'],
    'zanele.dlamini' => ['Zanele', 'Dlamini', 'Humanities'],
    'jose.nunez' => ['José', 'Núñez', 'Humanities'],
    'anneliese.mueller' => ['Anneliese', 'Müller', 'Humanities'],
    'dmitri.volkov' => ['Дмитрий', 'Волков', 'Humanities'],
    'aisha.bello' => ['Aisha', 'Bello', 'Humanities'],
    'oisin.macgowan' => ['Oisín', 'Mac Gowan', 'Humanities'],
    'ngoc.tran' => ['Thị Ngọc', 'Trần', 'Humanities'],
    'camille.dubois' => ['Camille', 'Dubois', 'Humanities'],
    'kwame.mensah' => ['Kwame', 'Mensah', 'Humanities'],
    'elif.yildiz' => ['Elif', 'Yıldız', 'Humanities'],
    'lukasz.wisniewski' => ['Łukasz', 'Wiśniewski', 'Humanities'],
    'noa.benami' => ['נועה', 'בן-עמי', 'Humanities'],
    'arjun.mehta' => ['Arjun', 'Mehta', 'Humanities'],
    'freya.lindqvist' => ['Freya', 'Lindqvist', 'Humanities'],
    'tama.ngata' => ['Tama', 'Ngata', 'Humanities'],
    // Philosophy.
    'isabela.dossantos' => ['Isabela', 'dos Santos', 'Humanities'],
    'minseo.kim' => ['민서', '김', 'Humanities'],
    'keoni.kahale' => ['Keoni', 'Kahale', 'Humanities'],
    'thandiwe.nkosi' => ['Thandiwe', 'Nkosi', 'Humanities'],
    'giorgos.papadopoulos' => ['Γιώργος', 'Παπαδόπουλος', 'Humanities'],
    'chloe.dangelo' => ['Chloe', "D'Angelo", 'Humanities'],
    'ravi.perera' => ['Ravi', 'Perera', 'Humanities'],
    'astrid.halvorsen' => ['Astrid', 'Halvorsen', 'Humanities'],
    'mehmet.kaya' => ['Mehmet', 'Kaya', 'Humanities'],
    'ines.carvalho' => ['Inês', 'Carvalho', 'Humanities'],
    // Special cases.
    'dylan.hughes' => ['Dylan', 'Hughes', 'Science'],
    'grace.nakamura' => ['Grace', 'Nakamura', 'Science'],
];
const SUSPENDED = 'dylan.hughes';
const NOT_ENROLLED = 'grace.nakamura';

/** Idnumber => name, parent, description. */
const CATEGORIES = [
    'DEMO-SCI' => ['Sciences', '', 'Laboratory and life sciences.'],
    'DEMO-LIFE' => ['Life Sciences', 'DEMO-SCI', 'Biology, ecology and physiology.'],
    'DEMO-HUM' => ['Humanities', '', 'History, philosophy and literature.'],
    'DEMO-COMP' => ['Computing', '', 'Programming, data and statistics.'],
];

/** Each tester changes things in the course of one area only. Everything else is for reading. */
const AREAS = [
    'student' => 'BIO101', 'marker' => 'HIST201', 'talk' => 'PHIL150',
    'author' => 'GEO210', 'office' => 'CHEM105', 'platform' => 'PLAT100',
];

/** Idnumbers of demo courses carry this prefix once the course is complete. */
const COURSE_PREFIX = 'DEMO-';

/** The students from one name to another in STUDENTS, both included. */
function students_between(string $first, string $last): array {
    $names = array_keys(STUDENTS);
    $from = array_search($first, $names);
    return array_slice($names, $from, array_search($last, $names) - $from + 1);
}

// ---------------------------------------------------------------------------------------------------
// Tools for building.
// ---------------------------------------------------------------------------------------------------

function progress(string $text): void {
    fwrite(STDERR, "$text\n");
}

function generator(string $component = ''): object {
    static $generator;
    $generator ??= new testing_data_generator();
    return $component === '' ? $generator : $generator->get_plugin_generator($component);
}

/** The time at an hour of the day, some days from today. */
function day(int $days, int $hour = 17, int $minute = 0): int {
    $date = usergetdate(time());
    return make_timestamp($date['year'], $date['mon'], $date['mday'] + $days, $hour, $minute);
}

function person(string $username): stdClass {
    static $people = [];
    return $people[$username] ??= core_user::get_user_by_username($username, '*', null, MUST_EXIST);
}

/** Does something as somebody, so that permissions, events and authorship are real. */
function as_person(string $username, callable $work): mixed {
    // A copy, because Moodle keeps what the person may do in it, and that changes with every enrolment.
    \core\session\manager::set_user($username === 'admin' ? get_admin() : clone person($username));
    try {
        return $work();
    } finally {
        \core\session\manager::set_user(get_admin());
    }
}

/** Moves records that Moodle has just made to the time at which they are supposed to have happened. */
function backdate(string $table, array $ids, int $when, array $fields): void {
    global $DB;
    foreach ($ids as $id) {
        $DB->update_record($table, ['id' => $id] + array_fill_keys($fields, $when));
    }
}

function html(string ...$paragraphs): string {
    $isblock = fn(string $text): bool => (bool) preg_match('/^<(h\d|ul|ol|table|p|pre|figure|blockquote)/', $text);
    return implode("\n", array_map(fn($text) => $isblock($text) ? $text : "<p>$text</p>", $paragraphs));
}

function bullets(string ...$items): string {
    return '<ul><li>' . implode('</li><li>', $items) . '</li></ul>';
}

/** Puts files (name => content) into a new draft area of the current user. */
function draft_files(array $files): int {
    global $USER;
    $itemid = file_get_unused_draft_itemid();
    foreach ($files as $name => $content) {
        get_file_storage()->create_file_from_string([
            'contextid' => context_user::instance($USER->id)->id, 'component' => 'user', 'filearea' => 'draft',
            'itemid' => $itemid, 'filepath' => '/', 'filename' => $name,
        ], $content);
    }
    return $itemid;
}

function pdf_file(string $title, array $lines): string {
    $pdf = new pdf();
    $pdf->SetTitle($title);
    $pdf->setPrintHeader(false);
    $pdf->setPrintFooter(false);
    $pdf->AddPage();
    $pdf->SetFont('helvetica', '', 12);
    $pdf->writeHTML("<h1>$title</h1>" . implode('', array_map(fn($line) => "<p>$line</p>", $lines)));
    return $pdf->Output('', 'S');
}

/** A labelled drawing of a plant cell. */
function cell_drawing(): string {
    $image = imagecreatetruecolor(640, 420);
    $colour = fn(int $r, int $g, int $b): int => imagecolorallocate($image, $r, $g, $b);
    $ink = $colour(30, 40, 30);
    imagefill($image, 0, 0, $colour(255, 255, 255));
    imagefilledrectangle($image, 40, 40, 600, 380, $colour(120, 170, 90));
    imagefilledrectangle($image, 52, 52, 588, 368, $colour(225, 242, 210));
    imagefilledellipse($image, 350, 220, 300, 220, $colour(190, 220, 240));
    imagefilledellipse($image, 140, 160, 110, 100, $colour(200, 160, 210));
    foreach ([[120, 300], [230, 330], [540, 100], [545, 320]] as [$x, $y]) {
        imagefilledellipse($image, $x, $y, 60, 30, $colour(60, 140, 60));
    }
    foreach (['Cell wall' => [60, 22], 'Nucleus' => [115, 155], 'Vacuole' => [325, 212], 'Chloroplast' => [85, 325]] as $label => [$x, $y]) {
        imagestring($image, 5, $x, $y, $label, $ink);
    }
    ob_start();
    imagepng($image);
    return ob_get_clean();
}

/** Builds one course. Every method acts as the right person and leaves the administrator in charge. */
final class course_builder {
    public readonly stdClass $course;
    /** @var stdClass[] Groups by name. */
    public array $groups = [];

    /**
     * @param array $record fields of the course
     * @param array[] $sections name, summary and further fields of each section, the first being section 0
     */
    public function __construct(array $record, array $sections, public readonly string $teacher, ?string $tutor, array $students) {
        global $DB;
        progress("  building {$record['shortname']}");
        $record['category'] = $DB->get_field('course_categories', 'id', ['idnumber' => $record['category']], MUST_EXIST);
        $this->course = generator()->create_course($record + [
            'summaryformat' => FORMAT_HTML, 'numsections' => count($sections) - 1, 'enablecompletion' => 1,
            'newsitems' => 3, 'startdate' => day(-30, 0), 'enddate' => day(120, 0),
        ]);
        foreach ($sections as $number => $section) {
            $existing = $DB->get_record('course_sections', ['course' => $this->course->id, 'section' => $number], '*', MUST_EXIST);
            course_update_section($this->course, $existing, $section + ['summaryformat' => FORMAT_HTML]);
        }
        $this->enrol([$teacher], 'editingteacher');
        $this->enrol(array_filter([$tutor]), 'teacher');
        $this->enrol($students, 'student');
    }

    /** Staff prepare a course before it starts; students get in on the first day. */
    public function enrol(array $usernames, string $role): void {
        $starts = $role === 'student' ? $this->course->startdate : min($this->course->startdate, day(-30, 0));
        foreach ($usernames as $username) {
            generator()->enrol_user(person($username)->id, $this->course->id, $role, 'manual', $starts);
        }
    }

    /** The idnumber says that the course is complete: a run that breaks off half way leaves none. */
    public function finish(): void {
        grade_regrade_final_grades($this->course->id);
        update_course((object) ['id' => $this->course->id, 'idnumber' => COURSE_PREFIX . $this->course->shortname]);
        rebuild_course_cache($this->course->id, true);
    }

    /** Adds an activity and returns its record, with its cmid. */
    public function add(string $modname, int $section, string $name, string $intro, array $options = []): stdClass {
        return as_person('admin', fn() => generator()->create_module($modname, $options + [
            'course' => $this->course->id, 'section' => $section, 'name' => $name, 'intro' => $intro, 'introformat' => FORMAT_HTML,
        ]));
    }

    public function page(int $section, string $name, string $content, array $options = []): stdClass {
        return $this->add('page', $section, $name, '', $options + [
            'content' => $content, 'contentformat' => FORMAT_HTML,
            'completion' => COMPLETION_TRACKING_AUTOMATIC, 'completionview' => 1,
        ]);
    }

    /** @param array $files name => content */
    public function files(string $modname, int $section, string $name, string $intro, array $files, array $options = []): stdClass {
        return $this->add($modname, $section, $name, $intro, $options + ['files' => as_person('admin', fn() => draft_files($files))]);
    }

    public function assign(int $section, string $name, string $intro, array $options = []): stdClass {
        return $this->add('assign', $section, $name, $intro, $options + [
            'assignsubmission_onlinetext_enabled' => 1, 'assignsubmission_file_enabled' => 1,
            'assignsubmission_file_maxfiles' => 3, 'assignsubmission_file_maxsizebytes' => 1048576,
            'assignfeedback_comments_enabled' => 1, 'submissiondrafts' => 0,
            'attemptreopenmethod' => ASSIGN_ATTEMPT_REOPEN_METHOD_MANUAL, 'maxattempts' => 3,
            'completion' => COMPLETION_TRACKING_AUTOMATIC, 'completionsubmit' => 1,
        ]);
    }

    /** @param string[] $members usernames */
    public function group(string $name, array $members, array $options = []): stdClass {
        $group = generator()->create_group(['courseid' => $this->course->id, 'name' => $name, 'description' => ''] + $options);
        foreach ($members as $username) {
            groups_add_member($group->id, person($username)->id);
        }
        return $this->groups[$name] = $group;
    }

    /** @param string[] $groups names */
    public function grouping(string $name, array $groups): stdClass {
        $grouping = generator()->create_grouping(['courseid' => $this->course->id, 'name' => $name, 'description' => '']);
        foreach ($groups as $group) {
            groups_assign_grouping($grouping->id, $this->groups[$group]->id);
        }
        return $grouping;
    }

    public function grade_category(string $name, float $weight = 0): int {
        global $DB;
        $category = generator()->create_grade_category(['courseid' => $this->course->id, 'fullname' => $name]);
        if ($weight) {
            $item = grade_item::fetch(['itemtype' => 'category', 'iteminstance' => $category->id]);
            $item->aggregationcoef = $weight;
            $item->update();
        }
        return $category->id;
    }

    public function grade_item(string $modname, stdClass $instance): grade_item {
        return grade_item::fetch(['courseid' => $this->course->id, 'itemtype' => 'mod', 'itemmodule' => $modname,
            'iteminstance' => $instance->id, 'itemnumber' => 0]);
    }

    /** Marks an activity as seen, as opening it would. */
    public function view(stdClass $instance, array $usernames): void {
        $completion = new completion_info($this->course);
        foreach ($usernames as $username) {
            as_person($username, function () use ($completion, $instance, $username) {
                $cm = get_fast_modinfo($this->course->id, person($username)->id)->get_cm($instance->cmid);
                if ($cm->modname === 'page') {
                    require_once($GLOBALS['CFG']->dirroot . '/mod/page/lib.php');
                    page_view($instance, $this->course, $cm, $cm->context);
                } else {
                    $completion->set_module_viewed($cm, person($username)->id);
                }
            });
        }
    }

    public function tick(stdClass $instance, array $usernames): void {
        foreach ($usernames as $username) {
            as_person($username, fn() => core_completion_external::update_activity_completion_status_manually($instance->cmid, true));
        }
    }

    public function event(string $name, string $description, int $start, int $duration, array $options = []): void {
        generator()->create_event($options + ['name' => $name, 'eventtype' => 'course', 'courseid' => $this->course->id,
            'description' => html($description), 'format' => FORMAT_HTML, 'timestart' => $start,
            'timeduration' => $duration, 'userid' => person($this->teacher)->id]);
    }

    /** Completing these activities completes the course. */
    public function require_for_completion(stdClass ...$instances): void {
        $data = (object) ['id' => $this->course->id, 'criteria_activity' => array_fill_keys(array_column($instances, 'cmid'), 1)];
        (new completion_criteria_activity())->update_config($data);
        foreach ([null, COMPLETION_CRITERIA_TYPE_ACTIVITY] as $type) {
            $aggregation = new completion_aggregation(['course' => $this->course->id, 'criteriatype' => $type], false);
            $aggregation->setMethod(COMPLETION_AGGREGATION_ALL);
            $aggregation->save();
        }
    }

    // Assignments.

    private function assignment(stdClass $instance): assign {
        [$course, $cm] = get_course_and_cm_from_cmid($instance->cmid, 'assign');
        return new assign(context_module::instance($cm->id), $cm, $course);
    }

    /**
     * Hands in work.
     *
     * @param array $files name => content
     * @param bool $draft leaves it as a draft, in an assignment that has drafts
     */
    public function hand_in(stdClass $instance, string $username, int $when, string $text, array $files = [], bool $draft = false): void {
        global $DB;
        as_person($username, function () use ($instance, $username, $text, $files, $draft) {
            $notices = [];
            $data = (object) ['userid' => person($username)->id];
            if ($instance->submissiondrafts && !$draft) {
                $data->submissionstatement = 1;
            }
            $data->onlinetext_editor = ['text' => html($text), 'format' => FORMAT_HTML, 'itemid' => file_get_unused_draft_itemid()];
            $data->files_filemanager = draft_files($files);
            $assign = $this->assignment($instance);
            $done = $assign->save_submission($data, $notices);
            if ($done && $instance->submissiondrafts && !$draft) {
                $done = $this->assignment($instance)->submit_for_grading($data, $notices);
            }
            if (!$done) {
                throw new moodle_exception("$username could not hand in $instance->name: " . implode(' ', $notices));
            }
        });
        $assign = $this->assignment($instance);
        $submissions = [$assign->get_user_submission(person($username)->id, false)];
        if ($instance->teamsubmission) {
            $team = $assign->get_group_submission(person($username)->id, 0, false);
            $submissions = $DB->get_records('assign_submission', ['assignment' => $instance->id, 'groupid' => $team->groupid])
                + $DB->get_records_list('assign_submission', 'userid', array_keys(groups_get_members($team->groupid, 'u.id')));
            $submissions = array_filter($submissions, fn($submission) => $submission->assignment == $instance->id);
        }
        backdate('assign_submission', array_column($submissions, 'id'), $when, ['timecreated', 'timemodified']);
    }

    /**
     * Grades work as the teacher.
     *
     * @param float|array|null $grade points or number of the scale item; for a rubric or guide: criterion => [score, remark]
     */
    public function grade(stdClass $instance, string $username, float|array|null $grade, string $feedback, array $options = []): void {
        as_person($this->teacher, function () use ($instance, $username, $grade, $feedback, $options) {
            $data = (object) ($options + ['attemptnumber' => -1, 'addattempt' => false, 'applytoall' => 1, 'workflowstate' => '',
                'assignfeedbackcomments_editor' => ['text' => html($feedback), 'format' => FORMAT_HTML]]);
            if (is_array($grade)) {
                $manager = get_grading_manager(context_module::instance($instance->cmid), 'mod_assign', 'submissions');
                $method = $manager->get_active_method();
                $values = array_map(fn($each) => ['score' => $each[0], 'remark' => $each[1]], $grade);
                $data->advancedgrading = generator("gradingform_$method")
                    ->get_submitted_form_data($manager->get_controller($method), 0, $values);
            } else {
                $data->grade = $grade;
            }
            $this->assignment($instance)->save_grade(person($username)->id, $data);
        });
    }

    public function extend(stdClass $instance, string $username, int $until): void {
        as_person($this->teacher, fn() => $this->assignment($instance)->save_user_extension(person($username)->id, $until));
    }

    /** @param string $method rubric or guide */
    public function marking_scheme(stdClass $instance, string $method, string $name, string $description, array $criteria): void {
        as_person($this->teacher, fn() => generator("gradingform_$method")->create_instance(
            context_module::instance($instance->cmid), 'mod_assign', 'submissions', $name, $description, $criteria));
    }

    // Quizzes.

    /**
     * Adds a quiz with questions of its own.
     *
     * @param array[] $questions name => GIFT text without the name, marks, right response, wrong response. The question
     *      generator needs PHPUnit, which is not installed here, so questions go through the importer. True is '1'.
     */
    public function quiz(int $section, string $name, string $intro, array $questions, array $options = []): stdClass {
        global $DB;
        $quiz = $this->add('quiz', $section, $name, $intro, $options + [
            'grade' => 100, 'completion' => COMPLETION_TRACKING_AUTOMATIC, 'completionusegrade' => 1,
        ]);
        $context = context_module::instance($quiz->cmid);
        $file = make_request_directory() . '/questions.gift';
        $gift = array_map(fn($name, $question) => "::$name::$question[0]", array_keys($questions), $questions);
        file_put_contents($file, implode("\n\n", $gift) . "\n");
        $import = new qformat_gift();
        $import->setCategory(question_get_default_category($context->id, true));
        $import->setContexts([$context]);
        $import->setCourse($this->course);
        $import->setFilename($file);
        $import->setRealfilename('questions.gift');
        $import->setCatfromfile(false);
        $import->setContextfromfile(false);
        $import->setStoponerror(true);
        $import->set_display_progress(false);
        if (!$import->importpreprocess() || !$import->importprocess() || count($import->questionids) !== count($questions)) {
            throw new moodle_exception("The questions of $name could not be imported: " . strip_tags(ob_get_contents()));
        }
        foreach ($import->questionids as $id) {
            $marks = $questions[$DB->get_field('question', 'name', ['id' => $id], MUST_EXIST)][1];
            quiz_add_quiz_question($id, $quiz, 0, $marks);
        }
        \mod_quiz\quiz_settings::create($quiz->id)->get_grade_calculator()->recompute_quiz_sumgrades();
        return $quiz;
    }

    /**
     * Takes a quiz.
     *
     * @param string[] $wrong names of the questions answered wrongly
     * @param array|null $only names of the questions answered at all; all if null
     */
    public function attempt(stdClass $quiz, array $questions, string $username, int $when, array $wrong = [],
            ?array $only = null, bool $finish = true): int {
        global $DB;
        return as_person($username, function () use ($quiz, $questions, $username, $when, $wrong, $only, $finish, $DB) {
            $attempt = generator('mod_quiz')->create_attempt($quiz->id, person($username)->id);
            $attemptobj = \mod_quiz\quiz_attempt::create($attempt->id);
            $responses = [];
            foreach ($attemptobj->get_slots() as $slot) {
                $name = $attemptobj->get_question_name($slot);
                $response = $questions[$name][in_array($name, $wrong) ? 3 : 2] ?? null;
                if ($response !== null && ($only === null || in_array($name, $only))) {
                    $responses[$slot] = is_array($response) ? $response : ['answer' => $response];
                }
            }
            if ($responses) {
                $attemptobj->process_submitted_actions($when, false, $responses);
            }
            if ($finish) {
                $attemptobj->process_submit($when, false);
                $attemptobj->process_grade_submission($when);
            }
            backdate('quiz_attempts', [$attempt->id], $when - 25 * MINSECS, ['timestart']);
            return (int) $attempt->id;
        });
    }

    /** Marks an answer that Moodle cannot mark itself. */
    public function mark_answer(int $attemptid, string $question, float $mark, string $comment): void {
        as_person($this->teacher, function () use ($attemptid, $question, $mark, $comment) {
            $attemptobj = \mod_quiz\quiz_attempt::create($attemptid);
            foreach ($attemptobj->get_slots() as $slot) {
                if ($attemptobj->get_question_name($slot) !== $question) {
                    continue;
                }
                $answer = $attemptobj->get_question_attempt($slot);
                $attemptobj->process_submitted_actions(time(), false, [
                    'slots' => (string) $slot,
                    $answer->get_control_field_name('sequencecheck') => (string) $answer->get_sequence_check_count(),
                    $answer->get_behaviour_field_name('comment') => html($comment),
                    $answer->get_behaviour_field_name('comment') . ':itemid' => (string) file_get_unused_draft_itemid(),
                    $answer->get_behaviour_field_name('commentformat') => (string) FORMAT_HTML,
                    $answer->get_behaviour_field_name('mark') => (string) $mark,
                    $answer->get_behaviour_field_name('maxmark') => (string) $answer->get_max_mark(),
                ]);
            }
        });
    }

    // Forums.

    public function forum(int $section, string $name, string $intro, array $options = []): stdClass {
        return $this->add('forum', $section, $name, $intro, $options);
    }

    public function announcements(array ...$threads): void {
        $forum = forum_get_course_forum($this->course->id, 'news');
        foreach ($threads as $thread) {
            $this->thread($forum, $thread);
        }
    }

    /**
     * Starts a discussion with all its replies.
     *
     * @param array $post username, hours ago, subject, message, replies; and options: private (reply), pinned
     * @param string|null $group name of the group whose discussion it is
     */
    public function thread(stdClass $forum, array $post, ?string $group = null): int {
        global $DB;
        [$username, $hoursago, $subject, $message] = $post;
        $groupid = $group === null ? -1 : (int) $this->groups[$group]->id;
        $options = empty($post['pinned']) ? [] : [['name' => 'discussionpinned', 'value' => 1]];
        $made = as_person($username, fn() => mod_forum_external::add_discussion($forum->id, $subject, html($message), $groupid, $options));
        $discussion = $DB->get_record('forum_discussions', ['id' => $made['discussionid']], '*', MUST_EXIST);
        $when = time() - $hoursago * HOURSECS;
        backdate('forum_posts', [$discussion->firstpost], $when, ['created', 'modified']);
        foreach ($post[4] ?? [] as $reply) {
            $this->reply((int) $discussion->firstpost, $subject, $reply);
        }
        $last = $DB->get_records('forum_posts', ['discussion' => $discussion->id], 'created DESC, id DESC', 'id, userid, created', 0, 1);
        $last = reset($last);
        $DB->update_record('forum_discussions', ['id' => $discussion->id, 'timemodified' => $last->created, 'usermodified' => $last->userid]);
        return (int) $discussion->id;
    }

    /** @param array $post username, hours ago, message, replies; and option private */
    private function reply(int $parent, string $subject, array $post): void {
        [$username, $hoursago, $message] = $post;
        $options = empty($post['private']) ? [] : [['name' => 'private', 'value' => 1]];
        $made = as_person($username, fn() => mod_forum_external::add_discussion_post($parent, "Re: $subject", html($message), $options));
        backdate('forum_posts', [$made['postid']], time() - $hoursago * HOURSECS, ['created', 'modified']);
        foreach ($post[3] ?? [] as $reply) {
            $this->reply($made['postid'], $subject, $reply);
        }
    }
}

function available_when(stdClass ...$conditions): string {
    return json_encode(\core_availability\tree::get_root_json($conditions));
}

/** Makes a course unless it is there. One without its idnumber is left from a run that broke off. */
function course_once(string $shortname, bool $fresh, callable $build): void {
    global $DB;
    $course = $DB->get_record('course', ['shortname' => $shortname]);
    if ($course && ($fresh || $course->idnumber !== COURSE_PREFIX . $shortname)) {
        progress("  deleting $shortname");
        // Assignments first: deleting a whole course leaves the extensions of its students in the calendar.
        foreach (get_fast_modinfo($course)->get_instances_of('assign') as $cm) {
            course_delete_module($cm->id);
        }
        delete_course($course, false);
        $course = false;
    }
    if (!$course) {
        $build()->finish();
    }
}

// ---------------------------------------------------------------------------------------------------
// Courses.
// ---------------------------------------------------------------------------------------------------

/** Area "student": everything a student meets, in every state. */
function build_biology(): course_builder {
    global $DB;
    $monday = students_between('amara.okafor', 'priya.raman');
    $thursday = students_between('finn.obrien', 'fatima.alzahra');
    $b = new course_builder([
        'fullname' => 'Cell Biology: How Cells Live and Divide', 'shortname' => 'BIO101', 'category' => 'DEMO-LIFE',
        'summary' => html('Every living thing is made of cells. This course follows one cell from its membrane to its '
            . 'division, with a laboratory session every week.'),
    ], [
        ['name' => 'Welcome', 'summary' => html('Read the safety sheet before your first session in the laboratory.')],
        ['name' => 'Week 1: What is a cell?', 'summary' => html('Cell theory, and what an electron microscope shows.')],
        ['name' => 'Week 2: Membranes and transport', 'summary' => html('Diffusion, osmosis and active transport.')],
        ['name' => 'Week 3: Energy in the cell', 'summary' => html('Respiration, mitochondria and ATP.')],
        ['name' => 'Week 4: Cell division', 'summary' => html('Mitosis and the cell cycle. Opens in a week.'),
            'availability' => available_when(\availability_date\condition::get_json('>=', day(7, 8)))],
        ['name' => 'Staff only: exam preparation', 'summary' => html('Not for students.'), 'visible' => 0],
    ], 'ingrid.solberg', 'mateo.quispe', [...$monday, ...$thursday, SUSPENDED]);
    $b->group('Lab Monday', $monday, ['enablemessaging' => 1]);
    $b->group('Lab Thursday', $thursday);
    $b->grouping('Lab groups', ['Lab Monday', 'Lab Thursday']);
    $labwork = $b->grade_category('Lab work');
    $tests = $b->grade_category('Tests');

    // Welcome.
    $b->announcements(
        ['ingrid.solberg', 300, 'Welcome to Cell Biology', 'Welcome! Bring a lab coat and closed shoes to every session. '
            . 'Goggles are in the cupboard by the door.'],
        ['ingrid.solberg', 30, 'Room change this week', 'The Thursday laboratory session moves to <strong>room B214</strong>, because the '
            . 'fume hood in B112 is being repaired.'],
    );
    $b->add('label', 0, '', html('<strong>Office hours:</strong> Tuesdays from 14:00 to 15:30, room B207.'));
    $b->files('resource', 0, 'Laboratory safety sheet', html('Read this before your first session.'), [
        'lab-safety.pdf' => pdf_file('Laboratory safety', [
            'Wear goggles whenever a liquid is open on the bench.', 'Tie back long hair and roll up loose sleeves.',
            'Report every spill to the teacher, however small.', 'Wash your hands before you leave.',
        ]),
    ], ['completion' => COMPLETION_TRACKING_AUTOMATIC, 'completionview' => 1]);
    $ask = $b->forum(0, 'Ask about the course', html('Questions about anything in the course. Somebody answers within a day.'));

    // Week 1.
    $parts = $b->page(1, 'The parts of a cell', html(
        'In 1665 Robert Hooke looked at cork through a microscope and saw small empty rooms. He called them <em>cells</em>. '
            . 'What he saw were only the walls: the living content had dried up long before.',
        '<h3>Two kinds of cell</h3>',
        'A <strong>prokaryotic</strong> cell, such as a bacterium, keeps its DNA loose in the cytoplasm. A <strong>eukaryotic</strong> '
            . 'cell keeps it in a nucleus and has other compartments, the organelles.',
        '<table><thead><tr><th>Organelle</th><th>What it does</th></tr></thead><tbody>'
            . '<tr><td>Nucleus</td><td>Holds the DNA</td></tr><tr><td>Ribosome</td><td>Builds proteins</td></tr>'
            . '<tr><td>Mitochondrion</td><td>Releases energy as ATP</td></tr><tr><td>Chloroplast</td><td>Captures light, in plants</td></tr>'
            . '</tbody></table>',
        'A typical animal cell measures 10 to 30 micrometres. Fifty of them side by side would span one millimetre.'));
    $b->files('resource', 1, 'Drawing of a plant cell', html('Label your own drawing in the same way.'), ['plant-cell.png' => cell_drawing()]);
    $b->files('resource', 1, 'Glossary for Ukrainian speakers', html('Prepared by Олена. Thank you!'), [
        'Клітина — словник.txt' => "клітина — cell\nядро — nucleus\nмембрана — membrane\nмітохондрія — mitochondrion\nподіл — division\n",
    ]);
    $library = $b->add('url', 1, 'The Cell Image Library', html('Thousands of micrographs, free to use in your reports.'), [
        'externalurl' => 'http://www.cellimagelibrary.org/', 'completion' => COMPLETION_TRACKING_MANUAL,
    ]);
    $glossary = $b->add('glossary', 1, 'Words we use', html('Add a word whenever you had to look one up.'), ['defaultapproval' => 1]);
    foreach ([
        ['ingrid.solberg', 'Organelle', 'A part of a cell with its own task, usually enclosed by a membrane.'],
        ['ingrid.solberg', 'Osmosis', 'The movement of water through a membrane towards the side with more dissolved substance.'],
        ['amara.okafor', 'ATP', 'Adenosine triphosphate: the molecule in which cells carry energy to where it is needed.'],
        ['olena.kovalenko', 'Turgor', 'The pressure of the water inside a plant cell against its wall. Without it a plant wilts.'],
    ] as [$author, $concept, $definition]) {
        as_person($author, fn() => mod_glossary_external::add_entry($glossary->id, $concept, html($definition), FORMAT_HTML));
    }
    $choice = $b->add('choice', 1, 'Which microscope session suits you?', html('There are four places in each session.'), [
        'option' => ['Tuesday 16:00', 'Wednesday 12:30', 'Friday 09:00'], 'limitanswers' => 1, 'limit' => [4, 4, 4],
        'showresults' => CHOICE_SHOWRESULTS_ALWAYS, 'publish' => 1, 'allowupdate' => 1, 'timeclose' => day(3),
    ]);
    $slots = array_keys($DB->get_records('choice_options', ['choiceid' => $choice->id], 'id'));
    $choicecm = get_coursemodule_from_id('choice', $choice->cmid, 0, false, MUST_EXIST);
    foreach (['amara.okafor' => 0, 'liam.murphy' => 0, 'priya.raman' => 2, 'maria.garcia' => 1, 'finn.obrien' => 2] as $who => $slot) {
        as_person($who, fn() => choice_user_submit_response($slots[$slot], choice_get_choice($choice->id), person($who)->id, $b->course, $choicecm));
    }

    // Week 2.
    $book = $b->add('book', 2, 'Crossing the membrane', html('A short reader in three chapters.'));
    foreach ([
        ['Diffusion', 0, 0, 'Particles move at random. Where there are more of them, more leave than arrive, so a crowd spreads out until '
            . 'it is even. Oxygen enters a cell in this way, without any effort by the cell.'],
        ['Why size matters', 1, 0, 'Diffusion is quick over a micrometre and hopeless over a metre: twice the distance takes four times as '
            . 'long. This is why cells stay small.'],
        ['Osmosis', 0, 0, 'Water crosses the membrane more easily than salt or sugar does. A red blood cell in pure water swells and bursts; '
            . 'in brine it shrivels.'],
        ['Active transport', 0, 0, 'The sodium-potassium pump pushes three sodium ions out and two potassium ions in for each ATP. A nerve '
            . 'cell spends about two thirds of its energy on it.'],
        ['Draft: facilitated diffusion', 0, 1, 'To be written. Hidden until it is.'],
    ] as $number => [$title, $sub, $hidden, $content]) {
        generator('mod_book')->create_chapter(['bookid' => $book->id, 'pagenum' => $number + 1, 'title' => $title, 'subchapter' => $sub,
            'hidden' => $hidden, 'content' => html($content), 'contentformat' => FORMAT_HTML]);
    }
    $b->files('folder', 2, 'Osmosis lab files', html('The method and the class measurements.'), [
        'method.txt' => "1. Cut five potato cylinders of 30 mm.\n2. Weigh each one.\n3. Leave them in sucrose solution for 40 minutes.\n"
            . "4. Dry and weigh them again.\n",
        'class-measurements.csv' => "sucrose_mol_per_l,mass_before_g,mass_after_g\n0.0,2.10,2.52\n0.2,2.08,2.27\n0.4,2.12,2.05\n0.6,2.09,1.80\n",
    ]);
    $report = $b->assign(2, 'Osmosis lab report', html('Write up the potato experiment in 300 to 500 words.',
        bullets('State your hypothesis.', 'Show the change in mass as a percentage.', 'Explain at which concentration nothing changes, and why.')),
        ['duedate' => day(-6), 'grade' => 100, 'submissiondrafts' => 1, 'gradecat' => $labwork]);
    $members = $b->quiz(2, 'Membranes check', html('Ten minutes, two attempts, the better one counts.'), $membranes = [
        'Osmosis' => ['Osmosis is the movement of water through a membrane.{T}', 1, '1', '0'],
        'Pump' => ['How many sodium ions leave the cell for each ATP?{#3}', 1, '3', '2'],
        'Energy' => ['Which kind of transport needs energy from the cell?{=Active transport ~Diffusion ~Osmosis ~Facilitated diffusion}', 2,
            'Active transport', 'Osmosis'],
    ], ['attempts' => 2, 'timelimit' => 600, 'timeclose' => day(-2), 'gradecat' => $tests]);
    $b->page(2, 'Model answer: osmosis lab', html('Nothing changes at about 0.35 mol/l, where the potato cells and the solution hold the '
        . 'same concentration. Publish this when every report is in.'), ['visible' => 0]);

    // Week 3.
    $b->page(3, 'Mitochondria and ATP', html('Glucose and oxygen go in; carbon dioxide, water and about 30 molecules of ATP come out. '
        . 'Most of the ATP is made on the folded inner membrane of the mitochondrion.', 'You turn over roughly your own body weight in ATP every day.'),
        ['availability' => available_when(\availability_completion\condition::get_json($parts->cmid, COMPLETION_COMPLETE))]);
    $essay = $b->assign(3, 'Mitochondria essay', html('Were mitochondria once bacteria? Weigh up the evidence in about 600 words.'),
        ['duedate' => day(4), 'submissiondrafts' => 1, 'assignsubmission_file_enabled' => 0,
            'assignsubmission_onlinetext_wordlimit' => 800, 'assignsubmission_onlinetext_wordlimit_enabled' => 1]);
    $practical = $b->assign(3, 'Microscope practical', html('Assessed in the laboratory. There is nothing to hand in.'), [
        'assignsubmission_onlinetext_enabled' => 0, 'assignsubmission_file_enabled' => 0, 'completion' => COMPLETION_TRACKING_NONE,
        'completionsubmit' => 0, 'duedate' => day(-1), 'grade' => 20, 'gradecat' => $labwork,
    ]);
    $energy = $b->quiz(3, 'Energy quiz', html('One attempt. Open book.'), $energyquestions = [
        'Where' => ['Where in the cell is most ATP made?{=Mitochondrion ~Nucleus ~Ribosome}', 1, 'Mitochondrion', 'Nucleus'],
        'Gas' => ['Which gas does respiration use up?{=oxygen =O2}', 1, 'oxygen', 'nitrogen'],
        'Explain' => ['Explain in your own words why the inner membrane is folded.{}', 3,
            ['answer' => '<p>Folds give more surface, so more ATP can be made at once.</p>', 'answerformat' => FORMAT_HTML], null],
    ], ['attempts' => 1, 'timeopen' => day(-3, 9), 'timeclose' => day(5), 'gradecat' => $tests]);
    $lesson = $b->add('lesson', 3, 'Reading a micrograph', html('Three steps to understand a picture from an electron microscope.'), ['grade' => 10, 'retake' => 0]);
    as_person('admin', function () use ($lesson) {
        $first = generator('mod_lesson')->create_content($lesson, ['title' => 'Look for the scale bar',
            'contents_editor' => ['text' => html('The bar tells you how large things are. No bar, no size.'), 'format' => FORMAT_HTML, 'itemid' => 0]]);
        generator('mod_lesson')->create_question_truefalse($lesson, ['title' => 'Try it', 'pageid' => $first->id,
            'contents_editor' => ['text' => html('A bar of 1 µm is as long as the object. The object is 1 µm long.'), 'format' => FORMAT_HTML, 'itemid' => 0],
            'answer_editor' => [['text' => 'True', 'format' => FORMAT_HTML], ['text' => 'False', 'format' => FORMAT_HTML]],
            'jumpto' => [LESSON_NEXTPAGE, LESSON_THISPAGE], 'score' => [1, 0]]);
    });
    $wiki = $b->add('wiki', 3, 'Shared lab notebook', html('One notebook for all of us.'), ['firstpagetitle' => 'Lab notebook']);
    as_person('amara.okafor', fn() => generator('mod_wiki')->create_first_page($wiki,
        ['content' => html('Monday: onion skin at 400x. The nuclei took the stain well. See [[Staining]].')]));
    as_person('priya.raman', fn() => generator('mod_wiki')->create_page($wiki,
        ['title' => 'Staining', 'content' => html('One drop of iodine solution, wait a minute, dab off the rest.')]));
    $survey = $b->add('feedback', 3, 'How were the first weeks?', html('Three questions, anonymous.'), ['anonymous' => FEEDBACK_ANONYMOUS_YES,
        'page_after_submit' => 'Thank you!']);
    generator('mod_feedback')->create_item_multichoice($survey, ['name' => 'The pace is', 'label' => 'pace', 'values' => "too slow\nright\ntoo fast"]);
    generator('mod_feedback')->create_item_textarea($survey, ['name' => 'What should we change?', 'label' => 'change']);
    $slides = $b->add('data', 3, 'Slide catalogue', html('One record for each slide in the cupboard.'));
    $fields = [];
    foreach (['Slide' => 'text', 'Magnification' => 'number', 'What you can see' => 'textarea'] as $name => $type) {
        $fields[] = generator('mod_data')->create_field((object) ['name' => $name, 'type' => $type, 'description' => ''], $slides)->field->id;
    }
    foreach ([['liam.murphy', 'Onion skin', '400', 'Cell walls and stained nuclei'], ['sofia.rossi', 'Human blood', '1000', 'Red cells without a nucleus']] as $row) {
        $author = array_shift($row);
        generator('mod_data')->create_entry($slides, array_combine($fields, $row), 0, [], ['approved' => 1], person($author)->id);
    }

    // Week 4, not open yet, and the section for staff.
    $b->page(4, 'Mitosis step by step', html(bullets('Prophase: the chromosomes condense.', 'Metaphase: they line up in the middle.',
        'Anaphase: the halves are pulled apart.', 'Telophase: two nuclei form.')));
    $drawing = $b->assign(4, 'Drawing of mitosis', html('Draw and label the four phases.'), ['duedate' => day(21), 'gradecat' => $labwork]);
    $b->page(5, 'Questions for the winter exam', html('1. Compare osmosis and active transport. 2. Why do cells stay small?'),
        // Hidden itself too, as Moodle does with what is in a section when a person hides it.
        ['visible' => 0]);

    // What the students did.
    $b->view($parts, ['amara.okafor', 'liam.murphy', 'priya.raman', 'maria.garcia', 'olena.kovalenko']);
    $b->tick($library, ['amara.okafor', 'olena.kovalenko']);
    $b->hand_in($report, 'amara.okafor', day(-7, 19), 'I expected the potato to gain mass in weak solutions. It gained 20% in pure water and lost '
        . '14% at 0.6 mol/l. The line crosses zero at 0.35 mol/l, where water enters and leaves equally fast.',
        ['osmosis-graph.csv' => "sucrose,change_percent\n0.0,20.0\n0.2,9.1\n0.4,-3.3\n0.6,-13.9\n"]);
    $b->hand_in($report, 'liam.murphy', day(-4, 23), 'Sorry that this is late. My potato gained mass in water and lost mass in sugar.');
    $b->hand_in($report, 'youssef.elamrani', day(-6, 11), 'Hypothesis: water moves towards the sugar. Results: still to add.', draft: true);
    $b->hand_in($report, 'priya.raman', day(-6, 15), 'The cylinders in pure water became firm and those in strong solution became soft. '
        . 'Turgor explains both.', ['Report Priya.txt' => "Potato cylinders, second series\n0.0 firm\n0.6 soft\n"]);
    $b->hand_in($report, 'finn.obrien', day(-8, 20), 'It got heavier.');
    $b->hand_in($report, 'maria.garcia', day(-6, 9), 'We measured five concentrations three times each. The mean change in mass was +19.6% in pure '
        . 'water and -13.2% at 0.6 mol/l.');
    $b->hand_in($report, 'olena.kovalenko', day(-9, 18), 'Гіпотеза: вода рухається до розчину з більшою концентрацією. In English: water moves '
        . 'towards the stronger solution, and my results agree.', ['Звіт — осмос.txt' => "Маса до: 2.10 г\nМаса після: 2.52 г\n"]);
    $b->extend($report, 'sofia.rossi', day(3));
    $b->extend($report, 'fatima.alzahra', day(-1));
    $b->grade($report, 'amara.okafor', 82, 'A clear report with a good graph. Say why you repeated the measurement.');
    $b->grade($report, 'liam.murphy', 64, 'The result is right. Numbers would make it convincing.');
    $b->grade($report, 'maria.garcia', 88, 'Careful work. Your repeats are exactly what I hoped to see.');
    $b->grade($report, 'olena.kovalenko', 77, 'Good reasoning. Add the units to your table.');
    $b->grade($report, 'finn.obrien', 35, 'Too short to show what you know. Please try again with numbers and an explanation.', ['addattempt' => true]);
    $b->hand_in($essay, 'amara.okafor', day(-1, 20), 'Mitochondria have their own circular DNA, as bacteria do. They also divide on their own.', draft: true);
    $b->hand_in($essay, 'liam.murphy', day(-1, 18), 'I think that they were. Their ribosomes have the size of those of bacteria, and some '
        . 'antibiotics harm both.');
    foreach (['amara.okafor' => 18, 'liam.murphy' => 14, 'priya.raman' => 16, 'maria.garcia' => 19, 'wei.zhang' => 11] as $who => $points) {
        $b->grade($practical, $who, $points, 'Seen in the laboratory.');
    }

    $b->attempt($members, $membranes, 'amara.okafor', day(-5, 16), ['Pump']);
    $b->attempt($members, $membranes, 'amara.okafor', day(-4, 16));
    $b->attempt($members, $membranes, 'liam.murphy', day(-5, 17), ['Energy']);
    $b->attempt($members, $membranes, 'priya.raman', day(-3, 12), ['Osmosis', 'Energy']);
    $b->attempt($members, $membranes, 'olena.kovalenko', day(-3, 13));
    $marked = $b->attempt($energy, $energyquestions, 'priya.raman', day(-1, 11), ['Gas']);
    $b->mark_answer($marked, 'Explain', 2.5, 'Right. Mention the proteins that sit in the membrane.');
    $b->attempt($energy, $energyquestions, 'maria.garcia', day(-1, 12)); // The essay waits for a mark.
    $b->attempt($energy, $energyquestions, 'liam.murphy', time() - 20 * MINSECS, only: ['Where'], finish: false);
    as_person('ingrid.solberg', fn() => \mod_quiz\quiz_settings::create($energy->id)->get_override_manager()->save_override(
        ['userid' => person('sofia.rossi')->id, 'timeclose' => day(9)]));

    $b->thread($ask, ['wei.zhang', 50, 'How long should the report be?', 'The page says 300 to 500 words. Does the table count?', [
        ['mateo.quispe', 47, 'No, tables and captions do not count.', [['wei.zhang', 46, '谢谢! Thank you.']]],
    ]]);
    $b->thread($ask, ['sofia.rossi', 20, 'Can I repeat the experiment at home?', 'I missed the session. I have potatoes, sugar and kitchen scales.', [
        ['ingrid.solberg', 18, 'Yes, if your scales show tenths of a gram. Take photographs.'],
        ['ingrid.solberg', 17, 'I have extended your deadline by a few days. Get well soon.', 'private' => true],
        ['amara.okafor', 12, 'I did that last year and it works well. Cut the pieces to the same length!'],
    ]]);

    // A mark that students must not see yet, one that the teacher changed by hand, and one outside any activity.
    $b->grade_item('assign', $practical)->set_hidden(1);
    as_person('ingrid.solberg', fn() => $b->grade_item('assign', $report)->update_final_grade(person('maria.garcia')->id, 95, 'gradebook',
        'Raised after a second look at the repeats.', FORMAT_HTML));
    $participation = generator()->create_grade_item(['courseid' => $b->course->id, 'itemname' => 'Participation', 'grademax' => 10]);
    $item = grade_item::fetch(['id' => $participation->id]);
    foreach (['amara.okafor' => 9, 'liam.murphy' => 7, 'wei.zhang' => 8, 'sofia.rossi' => 10] as $who => $points) {
        as_person('ingrid.solberg', fn() => $item->update_final_grade(person($who)->id, $points, 'gradebook'));
    }

    $b->require_for_completion($parts, $report, $essay, $drawing);
    $b->event('Visit to the botanical garden', 'We meet at the main gate. Bring a notebook.', day(6, 10), 3 * HOURSECS, ['location' => 'Main gate']);
    $b->event('Lab session: staining', 'Room B112, Monday group only.', day(2, 14), 2 * HOURSECS,
        ['eventtype' => 'group', 'groupid' => $b->groups['Lab Monday']->id]);
    return $b;
}

/** Area "marker": every way of grading, and enough work left to grade. */
function build_history(): course_builder {
    global $DB;
    $students = students_between('noah.vanderberg', 'tama.ngata');
    $b = new course_builder([
        'fullname' => 'Europe Between the Wars, 1918–1939', 'shortname' => 'HIST201', 'category' => 'DEMO-HUM',
        'summary' => html('Two decades between an armistice and an invasion: new borders, hyperinflation, the League of Nations and the '
            . 'collapse of democracies.'),
    ], [
        ['name' => 'About the course', 'summary' => ''],
        ['name' => 'Peace and its price', 'summary' => html('Versailles, reparations and the Dawes Plan.')],
        ['name' => 'The Weimar Republic', 'summary' => html('From the revolution of 1918 to the end in 1933.')],
        ['name' => 'The League of Nations', 'summary' => html('Teams present one crisis each.')],
        ['name' => 'Tests', 'summary' => ''],
    ], 'tendai.moyo', 'leila.haddad', $students);
    $b->group('Seminar A', array_slice($students, 0, 8));
    $b->group('Seminar B', array_slice($students, 8));
    $b->group('Team Åland', array_slice($students, 0, 4));
    $b->group('Team Corfu', array_slice($students, 4, 4));
    $b->group('Team Manchuria', array_slice($students, 8, 4));
    $b->group('Team Abyssinia', array_slice($students, 12, 4));
    $b->grouping('Seminars', ['Seminar A', 'Seminar B']);
    $teams = $b->grouping('Presentation teams', ['Team Åland', 'Team Corfu', 'Team Manchuria', 'Team Abyssinia']);
    $top = grade_category::fetch_course_category($b->course->id);
    $top->aggregation = GRADE_AGGREGATE_WEIGHTED_MEAN;
    $top->update('demo');
    $written = $b->grade_category('Written work', 60);
    $tests = $b->grade_category('Tests', 40);
    [$noah, $zanele, $jose, $anneliese, $dmitri, $aisha, $oisin, $ngoc, $camille, $kwame, $elif, $lukasz, $noa, $arjun, $freya, $tama] = $students;

    $b->announcements(['tendai.moyo', 200, 'Reading for the first seminar', 'Please read the extract from Keynes, <em>The Economic Consequences of the '
        . 'Peace</em>, before we meet.']);
    $b->page(1, 'What was agreed at Versailles', html('The treaty of 28 June 1919 reduced the German army to 100,000 men, returned '
        . 'Alsace-Lorraine to France and, in article 231, laid responsibility for the war on Germany and its allies.',
        'The sum of the reparations was left open. A commission set it in 1921 at 132 billion gold marks.'));
    $b->page(2, 'Hyperinflation in one loaf of bread', html('<table><thead><tr><th>Date</th><th>Price in marks</th></tr></thead><tbody>'
        . '<tr><td>January 1922</td><td>163</td></tr><tr><td>July 1923</td><td>3,465</td></tr>'
        . '<tr><td>September 1923</td><td>1,512,000</td></tr><tr><td>November 1923</td><td>201,000,000,000</td></tr></tbody></table>'));

    // Points: handed in on time and late, some graded, most waiting.
    $dawes = $b->assign(1, 'Source analysis: the Dawes Plan', html('Who wrote the source, for whom, and what does it leave out? 400 words.'),
        ['duedate' => day(-3), 'gradecat' => $written]);
    foreach ([
        [$noah, day(-5), 'The report was written by bankers for governments. It calls reparations a problem of business and leaves out the politics.'],
        [$zanele, day(-4), 'Dawes presents the loan as neutral help, but American banks earned well from it.'],
        [$jose, day(-3, 12), 'The source praises stability. It does not mention that the total debt remained the same.'],
        [$anneliese, day(-3, 16), 'Der Text richtet sich an Anleger. I read it as an advertisement for German bonds.'],
        [$dmitri, day(-1), 'The plan solved the crisis of 1923, not the question of guilt.'],
        [$aisha, day(-2, 9), 'The committee speaks of confidence nine times. Confidence was what it wanted to sell.'],
        [$oisin, day(-6), 'A plan by experts who say that they are only experts.'],
        [$camille, day(-4, 11), 'La source ignore la Ruhr. The occupation is hardly mentioned, though it caused the plan.'],
        [$elif, day(-3, 8), 'The plan tied Germany to American credit, which mattered greatly in 1929.'],
    ] as [$who, $when, $text]) {
        $b->hand_in($dawes, $who, $when, $text, $who === $noah ? ['dawes-notes.txt' => "p. 14: 'business, not politics'\np. 31: transfer committee\n"] : []);
    }
    $b->grade($dawes, $noah, 74, 'A sharp eye for what is missing. Quote the passage that you mean.');
    $b->grade($dawes, $zanele, 81, 'Very good. The point about the banks deserves a source of its own.');
    $b->grade($dawes, $dmitri, 58, 'Late, and more a claim than an analysis.');
    $b->extend($dawes, $kwame, day(2));

    // A rubric.
    $weimar = $b->assign(2, 'Essay: why did Weimar fail?', html('Choose one cause and defend it against the others. 1,200 words.'),
        ['duedate' => day(-8), 'gradecat' => $written]);
    $b->marking_scheme($weimar, 'rubric', 'Essay rubric', 'Used for every essay in this course.', [
        'Argument' => ['No clear claim' => 0, 'A claim with some support' => 10, 'A claim defended against objections' => 20],
        'Use of sources' => ['None' => 0, 'Sources are named' => 8, 'Sources are questioned' => 15],
        'Language' => ['Hard to follow' => 0, 'Clear' => 5],
    ]);
    foreach ([$noah, $zanele, $jose, $ngoc, $freya, $noa] as $number => $who) {
        $b->hand_in($weimar, $who, day(-9 - $number), 'The constitution gave the president emergency powers in article 48. From 1930 on they replaced '
            . 'parliament, and democracy ended before 1933.');
    }
    $b->grade($weimar, $noah, ['Argument' => [20, 'You take the objections seriously.'], 'Use of sources' => [8, 'Name the edition.'],
        'Language' => [5, '']], 'A convincing essay.');
    $b->grade($weimar, $jose, ['Argument' => [10, 'What about the depression?'], 'Use of sources' => [8, ''], 'Language' => [5, 'Good.']],
        'A solid start.');

    // A marking guide.
    $treaty = $b->assign(1, 'Commentary on article 231', html('Comment on the wording of the article in 300 words.'), ['duedate' => day(-5), 'gradecat' => $written]);
    $b->marking_scheme($treaty, 'guide', 'Commentary guide', 'Two criteria.', [
        'Context' => ['description' => 'Places the article in the negotiations.', 'descriptionmarkers' => '10 for the reparations commission.', 'maxscore' => 40],
        'Close reading' => ['description' => 'Works with the wording itself.', 'descriptionmarkers' => 'Look for "responsibility" against "guilt".', 'maxscore' => 60],
    ]);
    foreach ([$aisha, $oisin, $lukasz] as $who) {
        $b->hand_in($treaty, $who, day(-6), 'The article says "responsibility", not "guilt". The German translation chose the harder word.');
    }
    $b->grade($treaty, $aisha, ['Context' => [30, 'Who drafted it?'], 'Close reading' => [52, 'Excellent on the translation.']], 'Well read.');

    // A scale.
    $scaleid = $DB->get_field('scale', 'id', ['name' => 'Seminar contribution', 'courseid' => 0], IGNORE_MULTIPLE)
        ?: generator()->create_scale(['name' => 'Seminar contribution', 'scale' => 'Not yet,Getting there,Secure,Outstanding',
            'description' => 'How well somebody contributes to a seminar.'])->id;
    $reflection = $b->assign(2, 'Reflection on your seminar contribution', html('What did you add to the discussion this month? 150 words.'),
        ['duedate' => day(-2), 'grade' => -$scaleid]);
    foreach ([$noah, $anneliese, $kwame, $arjun] as $who) {
        $b->hand_in($reflection, $who, day(-3), 'I led the discussion of the Ruhr occupation and should have listened more.');
    }
    $b->grade($reflection, $noah, 4, 'You brought others into the discussion.');
    $b->grade($reflection, $anneliese, 3, 'Secure. Dare to disagree more.');

    // Teams: one graded, one waiting, two with nothing.
    $league = $b->assign(3, 'Team presentation: a crisis of the League', html('One set of slides or notes for each team.'),
        ['duedate' => day(-1), 'teamsubmission' => 1, 'teamsubmissiongroupingid' => $teams->id]);
    $b->hand_in($league, $noah, day(-2), 'Åland, 1921: the League decides for Finland, and Sweden accepts. A success, because both sides wanted one.',
        ['aland-slides.txt' => "1 Map\n2 The claim of Sweden\n3 The decision\n4 Why it held\n"]);
    $b->hand_in($league, $dmitri, day(-1, 10), 'Corfu, 1923: Italy bombards the island, and the League looks away.');
    $b->grade($league, $noah, 90, 'A model of teamwork.');

    // Marking workflow: some grades exist that students must not see.
    $timeline = $b->assign(2, 'Annotated timeline 1918–1933', html('Ten dates, with one sentence each on why they matter.'),
        ['duedate' => day(-4), 'markingworkflow' => 1, 'gradecat' => $written]);
    foreach ([$noah, $zanele, $oisin, $camille, $elif] as $who) {
        $b->hand_in($timeline, $who, day(-5), '9 November 1918: the republic is proclaimed twice in one day, by Scheidemann and by Liebknecht.');
    }
    $b->grade($timeline, $noah, 71, 'Good choice of dates.', ['workflowstate' => ASSIGN_MARKING_WORKFLOW_STATE_RELEASED]);
    $b->grade($timeline, $zanele, 66, 'Two dates are wrong.', ['workflowstate' => ASSIGN_MARKING_WORKFLOW_STATE_INREVIEW]);
    $b->grade($timeline, $oisin, 79, 'Lively sentences.', ['workflowstate' => ASSIGN_MARKING_WORKFLOW_STATE_READYFORRELEASE]);
    $b->grade($timeline, $camille, null, 'Still reading.', ['workflowstate' => ASSIGN_MARKING_WORKFLOW_STATE_INMARKING]);

    // Drafts and a second attempt, not due yet.
    $proposal = $b->assign(3, 'Research proposal', html('One question, three sources, 200 words.'), ['duedate' => day(6), 'submissiondrafts' => 1]);
    $b->hand_in($proposal, $anneliese, day(-2), 'Did the Locarno treaties change how newspapers wrote about the enemy?', draft: true);
    $b->hand_in($proposal, $lukasz, day(-4), 'Poland and the Little Entente.');
    $b->grade($proposal, $lukasz, 40, 'This is a topic, not yet a question. Please try again.', ['addattempt' => true]);
    $b->hand_in($proposal, $tama, day(-1), 'How did soldiers from New Zealand remember the Rhineland occupation?');

    $facts = $b->quiz(4, 'Interwar quiz', html('Seven questions of different kinds. The last one is marked by hand.'), $questions = [
        'Read this' => ['Answer without looking anything up.', 0, null, null],
        'Rentenmark' => ['The Rentenmark replaced the paper mark in November 1923.{T}', 1, '1', '0'],
        'Year' => ['In which year did the Wall Street crash happen?{#1929}', 1, '1929', '1931'],
        'Chancellor' => ['Who became chancellor on 30 January 1933?{=Adolf Hitler ~Franz von Papen ~Kurt von Schleicher ~Heinrich Brüning}', 2,
            'Adolf Hitler', 'Franz von Papen'],
        'City' => ['In which city did the League of Nations have its seat?{=Geneva =Genève =Genf}', 1, 'Geneva', 'The Hague'],
        'Treaties' => ['Match each treaty with the country it dealt with.{=Trianon -> Hungary =Saint-Germain -> Austria =Neuilly -> Bulgaria}', 3,
            ['Trianon' => 'Hungary', 'Saint-Germain' => 'Austria', 'Neuilly' => 'Bulgaria'],
            ['Trianon' => 'Austria', 'Saint-Germain' => 'Hungary', 'Neuilly' => 'Bulgaria']],
        'Appeasement' => ['Was appeasement a reasonable policy in 1936? Give one argument for each side.{}', 4,
            ['answer' => '<p>For: the public did not want war. Against: every concession made the next demand easier.</p>', 'answerformat' => FORMAT_HTML], null],
    ], ['attempts' => 1, 'timeclose' => day(4), 'gradecat' => $tests]);
    $first = $b->attempt($facts, $questions, $noah, day(-2, 10), ['Year']);
    $b->mark_answer($first, 'Appeasement', 3, 'Both sides, well put. An example would help.');
    $second = $b->attempt($facts, $questions, $zanele, day(-2, 11));
    $b->mark_answer($second, 'Appeasement', 4, 'Excellent.');
    $b->attempt($facts, $questions, $jose, day(-1, 9), ['Chancellor', 'City']);   // These two wait for a mark.
    $b->attempt($facts, $questions, $aisha, day(-1, 14), ['Treaties']);
    $b->attempt($facts, $questions, $camille, time() - 15 * MINSECS, only: ['Rentenmark', 'Year'], finish: false);

    $dates = $b->quiz(4, 'Key dates', html('As often as you like. The best attempt counts.'), $datequestions = [
        'Armistice' => ['The armistice was signed on 11 November 1918.{T}', 1, '1', '0'],
        'Rome' => ['In which year did Mussolini march on Rome?{#1922}', 1, '1922', '1925'],
        'Spain' => ['In which year did the Spanish civil war begin?{#1936}', 1, '1936', '1939'],
        'Pact' => ['Which month of 1939 saw the German-Soviet pact?{=August ~May ~September}', 1, 'August', 'May'],
    ], ['gradecat' => $tests]);
    $b->attempt($dates, $datequestions, $noah, day(-6, 15), ['Rome', 'Spain']);
    $b->attempt($dates, $datequestions, $noah, day(-5, 15), ['Spain']);
    $b->attempt($dates, $datequestions, $elif, day(-5, 18));
    $b->attempt($dates, $datequestions, $tama, day(-4, 8), ['Pact']);

    // The teacher changed a mark by hand; the reflection stays hidden until everybody has one.
    as_person('tendai.moyo', fn() => $b->grade_item('assign', $dawes)->update_final_grade(person($zanele)->id, 85, 'gradebook',
        'Four points more for the additional source.', FORMAT_HTML));
    $b->grade_item('assign', $reflection)->set_hidden(1);
    $b->event('Seminar: the Ruhr occupation', 'Bring two sources.', day(1, 11), 90 * MINSECS);
    return $b;
}

/** Area "talk": long threads, separate groups, many discussions. */
function build_philosophy(): course_builder {
    $students = students_between('isabela.dossantos', 'ines.carvalho');
    $b = new course_builder([
        'fullname' => 'Ethics and Society', 'shortname' => 'PHIL150', 'category' => 'DEMO-HUM',
        'summary' => html('How should we live together? A course that consists mostly of discussion.'),
    ], [
        ['name' => 'Start here', 'summary' => ''],
        ['name' => 'Discussions', 'summary' => html('Disagree with the argument, not with the person.')],
        ['name' => 'Reading and writing', 'summary' => ''],
    ], 'siobhan.oreilly', 'leila.haddad', $students);
    $b->group('Red seminar', array_slice($students, 0, 5), ['enablemessaging' => 1]);
    $b->group('Blue seminar', array_slice($students, 5));
    $b->grouping('Seminars', ['Red seminar', 'Blue seminar']);
    [$isabela, $minseo, $keoni, $thandiwe, $giorgos, $chloe, $ravi, $astrid, $mehmet, $ines] = $students;

    $b->announcements(['siobhan.oreilly', 150, 'How this course works', 'Write one post a week. It counts more to answer somebody than to be right.', 'pinned' => true]);
    $trolley = $b->forum(1, 'The trolley problem and after', html('Five people on one track, one on the other, and you at the switch.'));
    $chain = null;
    foreach (array_reverse([
        [$minseo, 'If numbers settle it, would you also push a man off a bridge to stop the trolley?'],
        [$isabela, 'No. Pushing uses him as a tool. The person on the side track is not a tool, only unlucky.'],
        [$minseo, 'That is the doctrine of double effect. Does the one person care about the difference?'],
        [$giorgos, 'Ο Καντ θα έλεγε ναι. For Kant a person is never merely a means. The difference is what makes it murder.'],
        [$keoni, 'Then Kant must also let five people die rather than lie to one. That cannot be right.'],
        [$giorgos, 'He would say that you answer for what you do, not for everything that you fail to prevent.'],
        [$astrid, 'A doctor who does nothing is blamed, though. Roles create duties.'],
        [$keoni, 'So the driver must act and a passer-by need not? I had not thought of that.'],
        [$astrid, 'Exactly. The question changes with who is standing at the switch.'],
        [$chloe, "That's the first answer here that I could use in real life."],
        [$isabela, 'I give in on the passer-by. I still would not push.'],
        [$minseo, '저도요. Me neither, and now I can say why.'],
    ]) as $number => [$who, $text]) {
        $chain = [$who, 70 - 4 * (12 - $number), $text, $chain ? [$chain] : []];
    }
    $b->thread($trolley, [$isabela, 96, 'Would you pull the switch?', 'I would. Five lives are more than one, and doing nothing is also a choice.', [
        $chain,
        [$thandiwe, 80, 'I would freeze, like most people. Should ethics not begin with what people can do?', [
            ['siobhan.oreilly', 78, '"Ought implies can" is an old principle. Look it up before Thursday.'],
            [$ravi, 60, 'Soldiers and nurses train so as not to freeze. So we can, if we prepare.'],
        ]],
        [$mehmet, 55, 'Real accidents are never this clear. The example cheats by telling us the result in advance.', [
            [$ines, 52, 'All thought experiments do. That is what makes them experiments.', [
                [$mehmet, 50, 'An experiment can surprise you. This one cannot.'],
            ]],
        ]],
        ['leila.haddad', 48, 'Chloe and Mehmet, please bring your two positions to the seminar.'],
    ]]);
    $b->thread($trolley, [$ravi, 40, 'Self-driving cars', 'Somebody has to write the rule in advance. Who should it be: the maker, the owner or parliament?', [
        [$chloe, 36, 'Parliament. A maker would sell the car that saves its buyer.'],
        ['siobhan.oreilly', 35, 'Your essay could begin with this question. Come and see me.', 'private' => true],
    ]]);

    $seminar = $b->forum(1, 'Seminar room', html('Each seminar sees only its own discussions.'),
        ['groupmode' => SEPARATEGROUPS, 'groupingid' => 0]);
    $b->thread($seminar, [$isabela, 30, 'Red: who presents Mill?', 'I can take chapter two. Who takes chapter four?', [[$keoni, 28, 'Me.']]], 'Red seminar');
    $b->thread($seminar, [$chloe, 29, 'Blue: meeting on Friday', 'Library, 12:00. Bring your notes on Rawls.', [[$astrid, 26, 'I will be ten minutes late.']]], 'Blue seminar');

    $weekly = $b->forum(1, 'A question a day', html('One question each day. Answer any of them.'));
    foreach ([
        'Is it wrong to break a promise to somebody who has died?', 'Can a law be legal and unjust?', 'Do we owe anything to people not yet born?',
        'Is there a duty to vote?', 'May a museum keep what was stolen a century ago?', 'Is privacy worth more than safety?',
        'Should organ donation be the default?', 'Can a company be ashamed?', 'Is it wrong to eat meat?', 'Do animals have rights or only interests?',
        'When is civil disobedience justified?', 'Is a gift ever free?', 'Should the rich pay more for the same fine?', 'May parents choose a school by faith?',
        'Is luck unfair?', 'Can you forgive on behalf of others?', 'Is it lying to say nothing?', 'Should a city pull down its old statues?',
        'Do we need borders?', 'Would you want to live forever?', 'Is boredom a moral failing?', 'Can a machine be blamed?', 'What makes an apology real?',
    ] as $number => $question) {
        $who = $students[$number % count($students)];
        $other = $students[($number + 3) % count($students)];
        $replies = $number % 3 === 0 ? [[$other, 24 * (24 - $number) - 5, 'I changed my mind about this twice while I was writing. In the end: it depends on who pays the price.']] : [];
        $b->thread($weekly, [$who, 24 * (24 - $number), $question, "$question Give one reason for each answer before you choose.", $replies]);
    }

    $b->page(2, 'Mill in one page', html('John Stuart Mill holds that actions are right in proportion as they promote happiness. Yet he adds that '
        . 'some pleasures are worth more than others: "better to be Socrates dissatisfied than a fool satisfied".'));
    $journal = $b->assign(2, 'Discussion journal', html('Describe one moment at which somebody changed your mind.'), ['duedate' => day(2)]);
    $b->hand_in($journal, $isabela, day(-1), 'Astrid changed my mind about the passer-by at the switch.');
    $b->event('Guest lecture: ethics in medicine', 'Dr. Nkechi Obi, in the main hall. Everybody is welcome.', day(8, 18), 90 * MINSECS, ['location' => 'Main hall']);
    return $b;
}

/** For reading only: the course with nearly everybody in it. */
function build_programming(): course_builder {
    $students = array_values(array_diff(array_keys(STUDENTS), [SUSPENDED, NOT_ENROLLED]));
    $b = new course_builder([
        'fullname' => 'Programming with Python', 'shortname' => 'PROG101', 'category' => 'DEMO-COMP',
        'summary' => html('From the first <code>print</code> to a small program of your own. Open to every student of the school.'),
    ], [
        ['name' => 'General', 'summary' => ''],
        ['name' => 'First steps', 'summary' => html('Values, names and conditions.')],
        ['name' => 'Loops and functions', 'summary' => html('Saying things once.')],
        ['name' => 'A program of your own', 'summary' => ''],
    ], 'kenji.watanabe', 'mateo.quispe', $students);
    $practice = $b->grade_category('Exercises');

    $b->announcements(['kenji.watanabe', 260, 'Which Python?', 'Install version 3.12 or later. If you cannot install anything, use a machine in room C10.']);
    $names = $b->page(1, 'Values and names', html('A name refers to a value. Assignment binds the name; it copies nothing.',
        "<pre><code>a = [1, 2]\nb = a\nb.append(3)\nprint(a)   # [1, 2, 3]</code></pre>", 'Both names refer to the same list, so a change through one '
        . 'shows through the other.'));
    $b->files('resource', 1, 'hello.py', html('The smallest useful program.'), ['hello.py' => "name = input('Your name? ')\nprint(f'Hello, {name}!')\n"]);
    $b->add('url', 1, 'The Python tutorial', html('The official one. Chapters 1 to 4 are enough for now.'), ['externalurl' => 'https://docs.python.org/3/tutorial/']);
    $loops = $b->page(2, 'Two kinds of loop', html('Use <code>for</code> when you know what to go through, and <code>while</code> when you only know when to stop.',
        "<pre><code>for word in text.split():\n    print(word)\n\nwhile guess != secret:\n    guess = int(input())</code></pre>"));

    $fizz = $b->assign(2, 'FizzBuzz', html('Print the numbers from 1 to 100. For multiples of three print <code>Fizz</code>, for multiples of five '
        . '<code>Buzz</code>, for multiples of both <code>FizzBuzz</code>.'), ['duedate' => day(-10), 'grade' => 10, 'gradecat' => $practice]);
    $solution = "for n in range(1, 101):\n    print('Fizz' * (n % 3 == 0) + 'Buzz' * (n % 5 == 0) or n)\n";
    // Every fifth student handed in nothing, every seventh was late, every fourth still waits for a mark.
    foreach ($students as $number => $who) {
        if ($number % 5 === 4) {
            continue;
        }
        $b->hand_in($fizz, $who, $number % 7 === 6 ? day(-9, 9) : day(-11 - $number % 4, 12), 'My solution is in the file.', ['fizzbuzz.py' => $solution]);
        if ($number % 4 !== 3) {
            $points = 5 + $number % 6;
            $b->grade($fizz, $who, $points, $points >= 8 ? 'Correct and easy to read.' : 'It works. Can you do it without repeating the condition?');
        }
    }
    $b->assign(3, 'Your own program', html('Fifty lines or more that solve a problem you have. Include a file README.txt.'),
        ['duedate' => day(14), 'allowsubmissionsfromdate' => day(-2), 'cutoffdate' => day(20), 'gradecat' => $practice]);

    $basics = $b->quiz(2, 'Python basics', html('Four questions. One attempt.'), $questions = [
        'Type' => ['What is the type of the value 3 / 2 in Python 3?{=float ~int ~fraction}', 1, 'float', 'int'],
        'Range' => ['How many numbers does range(2, 10) produce?{#8}', 1, '8', '9'],
        'Mutable' => ['A tuple can be changed after it has been made.{F}', 1, '0', '1'],
        'Keyword' => ['Which keyword starts the definition of a function?{=def}', 1, 'def', 'func'],
    ], ['attempts' => 1, 'grade' => 20, 'timeclose' => day(-1)]);
    foreach (array_slice($students, 0, 30) as $number => $who) {
        $b->attempt($basics, $questions, $who, day(-4, 8 + $number % 10), array_slice(array_keys($questions), 0, $number % 4));
    }

    $desk = $b->forum(0, 'Help desk', html('Paste the whole error message, please.'));
    $b->thread($desk, ['jose.nunez', 44, 'IndentationError in line 3', '<pre>IndentationError: unexpected indent</pre> It looks fine to me.', [
        ['arjun.mehta', 43, 'You mixed tabs and spaces. Your editor can show them.', [['jose.nunez', 42, '¡Gracias! That was it.']]],
    ]]);
    $b->view($names, array_slice($students, 0, 25));
    $b->view($loops, array_slice($students, 0, 12));

    // Students assess each other's work, and the assessment is under way.
    $review = $b->add('workshop', 3, 'Peer review: plan of your program', html('Hand in a plan, then read the plans of two others.'), ['strategy' => 'accumulative']);
    [$course, $cm] = get_course_and_cm_from_cmid($review->cmid, 'workshop');
    $workshop = new workshop($review, $cm, $course);
    as_person('kenji.watanabe', function () use ($workshop) {
        $form = ['workshopid' => $workshop->id, 'strategy' => 'accumulative', 'norepeats' => 2];
        foreach (['Is it clear what the program will do?', 'Can it be done in two weeks?'] as $number => $question) {
            $form += ["dimensionid__idx_$number" => 0, "grade__idx_$number" => 10, "weight__idx_$number" => 1,
                "description__idx_{$number}_editor" => ['text' => html($question), 'format' => FORMAT_HTML, 'itemid' => file_get_unused_draft_itemid()]];
        }
        global $PAGE;
        $PAGE->set_context($workshop->context);
        $workshop->grading_strategy_instance()->save_edit_strategy_form((object) $form);
        $workshop->switch_phase(workshop::PHASE_SUBMISSION);
    });
    $plans = [];
    foreach (['noah.vanderberg' => 'A quiz about capitals', 'chloe.dangelo' => 'A rota for our flat', 'tama.ngata' => 'Tide tables for Hawke’s Bay'] as $who => $title) {
        $made = as_person($who, fn() => mod_workshop_external::add_submission($workshop->id, $title, html("$title: it reads a file, asks a few questions and prints the result."), FORMAT_HTML));
        $plans[$who] = $made['submissionid'];
    }
    as_person('kenji.watanabe', function () use ($workshop, $plans) {
        foreach ($plans as $author => $id) {
            foreach (array_diff(array_keys($plans), [$author]) as $reviewer) {
                $workshop->add_allocation($workshop->get_submission_by_id($id), person($reviewer)->id);
            }
        }
        $workshop->switch_phase(workshop::PHASE_ASSESSMENT);
    });
    $b->event('Coding café', 'Bring a program that does not work.', day(3, 16), 2 * HOURSECS, ['location' => 'Room C10']);
    return $b;
}

/** For reading only: finished months ago. */
function build_statistics(): course_builder {
    $students = students_between('ngoc.tran', 'minseo.kim');
    $b = new course_builder([
        'fullname' => 'Statistics I (last year)', 'shortname' => 'STAT110', 'category' => 'DEMO-COMP', 'startdate' => day(-330, 0), 'enddate' => day(-150, 0),
        'summary' => html('Means, spread and samples. This course has ended; its material stays available.'),
    ], [['name' => 'General', 'summary' => ''], ['name' => 'Describing data', 'summary' => ''], ['name' => 'Samples', 'summary' => '']], 'kenji.watanabe', null, $students);
    $page = $b->page(1, 'Mean or median?', html('Nine people earn 30,000 a year and one earns a million. The mean is 127,000, the median 30,000. Which one '
        . 'describes the group?'));
    $project = $b->assign(2, 'Survey project', html('Ask thirty people one question and describe the answers.'), ['duedate' => day(-160)]);
    $exam = $b->quiz(2, 'Final test', html('Closed.'), $questions = [
        'Median' => ['What is the median of 3, 9, 4, 1 and 7?{#4}', 1, '4', '5'],
        'Outlier' => ['One extreme value moves the median more than the mean.{F}', 1, '0', '1'],
    ], ['grade' => 50, 'timeopen' => day(-156), 'timeclose' => day(-155)]);
    $b->require_for_completion($page, $project);
    foreach ($students as $number => $who) {
        $b->view($page, [$who]);
        $b->attempt($exam, $questions, $who, day(-155, 10), $number % 3 === 0 ? ['Outlier'] : []);
        if ($number !== 3) { // One of them never finished the course.
            $b->hand_in($project, $who, day(-162, 15), 'I asked thirty people how they travel to school. The median journey takes 24 minutes.');
            $b->grade($project, $who, 60 + 3 * $number, 'Well described.');
        }
    }
    return $b;
}

/** For reading only, and only by staff: planned for next term. */
function build_poetry(): course_builder {
    $b = new course_builder([
        'fullname' => 'Poetry in Translation', 'shortname' => 'LIT305', 'category' => 'DEMO-HUM', 'visible' => 0, 'startdate' => day(45, 0), 'enddate' => day(160, 0),
        'summary' => html('In preparation for next term. Students are enrolled but cannot see it yet.'),
    ], [['name' => 'General', 'summary' => ''], ['name' => 'What is lost?', 'summary' => '']], 'siobhan.oreilly', null,
        ['amara.okafor', 'noah.vanderberg', 'isabela.dossantos']);
    $b->page(1, 'Nineteen ways of looking at Wang Wei', html('One poem of four lines, and nineteen translations. None is wrong and none is enough.'));
    $b->assign(1, 'Translate four lines', html('From any language that you can read.'), ['duedate' => day(60)]);
    return $b;
}

/** Area "author": people and named sections, but nothing in them. */
function build_geography(): course_builder {
    return new course_builder([
        'fullname' => 'Field Methods in Geography', 'shortname' => 'GEO210', 'category' => 'DEMO-SCI',
        'summary' => html('Maps, transects and interviews. The course is still empty: its content is yours to make.'),
    ], [
        ['name' => 'General', 'summary' => ''], ['name' => 'Reading a map', 'summary' => ''],
        ['name' => 'A day in the field', 'summary' => ''], ['name' => 'Writing it up', 'summary' => ''],
    ], 'kenji.watanabe', 'leila.haddad', ['camille.dubois', 'kwame.mensah', 'elif.yildiz']);
}

/** Area "office": enrolments, groups and settings to change. */
function build_chemistry(): course_builder {
    $students = students_between('lukasz.wisniewski', 'minseo.kim');
    $b = new course_builder([
        'fullname' => 'Chemistry Laboratory Induction', 'shortname' => 'CHEM105', 'category' => 'DEMO-SCI',
        'summary' => html('Three benches, three weeks. Everybody needs this before working in the laboratory alone.'),
    ], [['name' => 'General', 'summary' => ''], ['name' => 'Bench work', 'summary' => '']], 'ingrid.solberg', 'mateo.quispe', $students);
    $b->group('Bench 1', array_slice($students, 0, 3));
    $b->group('Bench 2', array_slice($students, 3, 3));
    $b->group('Bench 3', []); // Nobody yet.
    $b->grouping('Benches', ['Bench 1', 'Bench 2', 'Bench 3']);
    $b->page(1, 'Naming what is in the bottle', html('No label, no use. A label names the substance, its concentration, the date and you.'));
    return $b;
}

/** Area "platform": a little of everything, for trying clients, transports and the gateway. */
function build_platform(): course_builder {
    $students = students_between('keoni.kahale', 'chloe.dangelo');
    $b = new course_builder([
        'fullname' => 'Study Skills', 'shortname' => 'PLAT100', 'category' => 'DEMO-HUM',
        'summary' => html('Taking notes, planning a week, and reading & remembering.'),
    ], [['name' => 'General', 'summary' => ''], ['name' => 'Planning', 'summary' => '']], 'tendai.moyo', 'leila.haddad', $students);
    $b->page(1, 'Planning a week', html('Write down what is fixed first. Then give the hardest task the best hour.'));
    $b->add('label', 1, '', html('Try it for one week before you judge it.'));
    $plan = $b->assign(1, 'Plan of my week', html('A table or a list, whichever you will use.'), ['duedate' => day(3)]);
    $b->hand_in($plan, 'keoni.kahale', day(-1), 'Mornings: reading. Afternoons: surfing, then the exercises.');
    $forum = $b->forum(0, 'Tips', html('What works for you?'));
    $b->thread($forum, ['thandiwe.nkosi', 25, 'Twenty-five minutes', 'I set a timer for 25 minutes and then walk around. It helps.', [
        ['chloe.dangelo', 20, "I'd never come back from the walk."],
    ]]);
    $b->quiz(1, 'Do you know how you learn?', html('Two questions.'), [
        'Reread' => ['Rereading a text is the best way to remember it.{F}', 1, '0', '1'],
        'Sleep' => ['Sleep helps you to remember what you learned.{T}', 1, '1', '0'],
    ], ['timeclose' => day(5)]);
    return $b;
}

const COURSES = [
    'BIO101' => 'build_biology', 'HIST201' => 'build_history', 'PHIL150' => 'build_philosophy', 'PROG101' => 'build_programming',
    'STAT110' => 'build_statistics', 'LIT305' => 'build_poetry', 'GEO210' => 'build_geography', 'CHEM105' => 'build_chemistry', 'PLAT100' => 'build_platform',
];

// ---------------------------------------------------------------------------------------------------
// Around the courses.
// ---------------------------------------------------------------------------------------------------

function make_people(bool $fresh): void {
    global $DB;
    foreach (TEACHERS + TUTORS + MANAGERS + STUDENTS as $username => [$firstname, $lastname, $department]) {
        $fields = ['firstname' => $firstname, 'lastname' => $lastname, 'department' => $department,
            'suspended' => $username === SUSPENDED ? 1 : 0, 'email' => "$username@example.com"];
        $existing = $DB->get_field('user', 'id', ['username' => $username, 'deleted' => 0]);
        if (!$existing) {
            generator()->create_user($fields + ['username' => $username, 'password' => PASSWORD, 'middlename' => '', 'alternatename' => '',
                'firstnamephonetic' => '', 'lastnamephonetic' => '', 'city' => 'Northfield', 'country' => 'GB']);
        } else if ($fresh) {
            user_update_user(['id' => $existing, 'password' => PASSWORD] + $fields);
        }
    }
    $manager = $DB->get_field('role', 'id', ['shortname' => 'manager'], MUST_EXIST);
    foreach (array_keys(MANAGERS) as $username) {
        role_assign($manager, person($username)->id, context_system::instance()->id);
    }
}

function make_categories(): void {
    global $DB;
    foreach (CATEGORIES as $idnumber => [$name, $parent, $description]) {
        if (!$DB->record_exists('course_categories', ['idnumber' => $idnumber])) {
            generator()->create_category(['name' => $name, 'idnumber' => $idnumber, 'description' => html($description), 'descriptionformat' => FORMAT_HTML,
                'parent' => $parent ? $DB->get_field('course_categories', 'id', ['idnumber' => $parent], MUST_EXIST) : 0]);
        }
    }
}

/** Idnumber => name, visible, members. */
function cohorts(): array {
    return [
        'DEMO-SCI-Y1' => ['Science, first year', 1, students_between('amara.okafor', 'fatima.alzahra')],
        'DEMO-HUM-Y2' => ['Humanities, second year', 1, students_between('noah.vanderberg', 'ines.carvalho')],
        'DEMO-BURSARY' => ['Bursary holders', 0, ['wei.zhang', 'zanele.dlamini', 'tama.ngata', 'grace.nakamura']],
    ];
}

function make_cohorts(bool $fresh): void {
    global $DB;
    foreach (cohorts() as $idnumber => [$name, $visible, $members]) {
        $cohort = $DB->get_record('cohort', ['idnumber' => $idnumber]);
        if ($cohort && $fresh) {
            cohort_delete_cohort($cohort);
            $cohort = false;
        }
        if (!$cohort) {
            $cohort = generator()->create_cohort(['name' => $name, 'idnumber' => $idnumber, 'visible' => $visible, 'description' => '']);
            foreach ($members as $username) {
                cohort_add_member($cohort->id, person($username)->id);
            }
        }
    }
}

/** Two people, whether both have read everything, and the messages: who, hours ago, what. */
function conversations(): array {
    return [
        [['amara.okafor', 'liam.murphy'], false, [
            ['amara.okafor', 28, 'Are you going to the botanical garden on the class trip?'],
            ['liam.murphy', 27, 'Yes! Shall we share a notebook?'],
            ['amara.okafor', 26, "Good idea. I'll bring the pencils."],
            ['liam.murphy', 3, 'Did you finish the mitochondria essay? I am stuck on the ribosomes.'],
        ]],
        [['amara.okafor', 'ingrid.solberg'], true, [
            ['amara.okafor', 74, 'Dear Ms Solberg, may I use my own graph instead of the class data?'],
            ['ingrid.solberg', 70, 'Of course, as long as you attach the numbers.'],
        ]],
        [['wei.zhang', 'mateo.quispe'], false, [['mateo.quispe', 22, '你好! The lab report is still missing. Do you need help with it?']]],
        [['isabela.dossantos', 'minseo.kim'], false, [
            ['isabela.dossantos', 9, 'You nearly convinced me about the bridge.'],
            ['minseo.kim', 8, 'Nearly? 😄'],
            ['minseo.kim', 7, 'Shall we present together on Thursday?'],
        ]],
        [['chloe.dangelo', 'siobhan.oreilly'], true, [
            ['chloe.dangelo', 51, 'Is it all right if I write about self-driving cars & insurance?'],
            ['siobhan.oreilly', 49, 'Yes. Keep it to one country.'],
        ]],
        [['noah.vanderberg', 'tendai.moyo'], false, [['tendai.moyo', 5, 'Your timeline is marked. Would you like to show it in the seminar?']]],
    ];
}

function make_messages(bool $fresh): void {
    foreach (conversations() as [$usernames, $read, $messages]) {
        $ids = array_map(fn($username) => (int) person($username)->id, $usernames);
        $existing = \core_message\api::get_conversation_between_users($ids);
        if ($existing && $fresh) {
            \core_message\api::delete_all_conversation_data($existing);
        } else if ($existing) {
            continue;
        }
        $conversation = \core_message\api::create_conversation(\core_message\api::MESSAGE_CONVERSATION_TYPE_INDIVIDUAL, $ids);
        foreach ($messages as [$from, $hoursago, $text]) {
            $sent = as_person($from, fn() => \core_message\api::send_message_to_conversation(
                (int) person($from)->id, $conversation->id, $text, FORMAT_MOODLE));
            backdate('messages', [$sent->id], time() - $hoursago * HOURSECS, ['timecreated']);
        }
        if ($read) {
            foreach ($ids as $id) {
                \core_message\api::mark_all_messages_as_read($id, $conversation->id);
            }
        }
    }
}

function make_events(bool $fresh): void {
    global $DB;
    $humanities = $DB->get_field('course_categories', 'id', ['idnumber' => 'DEMO-HUM'], MUST_EXIST);
    foreach ([
        ['uuid' => 'demo-closed', 'name' => 'School closed: maintenance day', 'eventtype' => 'site', 'timestart' => day(10, 0), 'timeduration' => DAYSECS],
        ['uuid' => 'demo-open-day', 'name' => 'Humanities open day', 'eventtype' => 'category', 'categoryid' => $humanities, 'timestart' => day(12, 10), 'timeduration' => 4 * HOURSECS],
        ['uuid' => 'demo-study', 'name' => 'Study with Liam', 'eventtype' => 'user', 'userid' => person('amara.okafor')->id, 'timestart' => day(1, 18), 'timeduration' => HOURSECS],
    ] as $event) {
        $existing = $DB->get_field('event', 'id', ['uuid' => $event['uuid']]);
        if ($existing && $fresh) {
            calendar_event::load($existing)->delete();
            $existing = false;
        }
        if (!$existing) {
            generator()->create_event($event + ['userid' => get_admin()->id, 'description' => '']);
        }
    }
}

/** Name => source, columns, audience. */
function reports(): array {
    global $DB;
    $managers = $DB->get_field('role', 'id', ['shortname' => 'manager'], MUST_EXIST);
    return [
        'Student directory' => [\core_user\reportbuilder\datasource\users::class,
            ['user:fullname', 'user:username', 'user:department', 'user:suspended'],
            [\core_reportbuilder\reportbuilder\audience\systemrole::class, ['roles' => [$managers]]]],
        'Who takes what' => [\core_course\reportbuilder\datasource\participants::class,
            ['course:fullname', 'user:fullname', 'enrol:name'],
            [\core_reportbuilder\reportbuilder\audience\manual::class, ['users' => [person('ingrid.solberg')->id, person('ruth.adeyemi')->id]]]],
    ];
}

function make_reports(bool $fresh): void {
    global $DB;
    $generator = generator('core_reportbuilder');
    foreach (reports() as $name => [$source, $columns, [$audience, $config]]) {
        $existing = $DB->get_field('reportbuilder_report', 'id', ['name' => $name]);
        // The audience comes last: a report without one is left from a run that broke off.
        if ($existing && ($fresh || !$DB->record_exists('reportbuilder_audience', ['reportid' => $existing]))) {
            \core_reportbuilder\local\helpers\report::delete_report($existing);
            $existing = false;
        }
        if (!$existing) {
            $report = $generator->create_report(['name' => $name, 'source' => $source, 'default' => false]);
            foreach ($columns as $column) {
                $generator->create_column(['reportid' => $report->get('id'), 'uniqueidentifier' => $column]);
            }
            $generator->create_audience(['reportid' => $report->get('id'), 'classname' => $audience, 'configdata' => $config]);
        }
    }
}

/** The same fixed, obviously fake tokens as docker/seed.php. */
function token(stdClass $user): string {
    global $DB;
    $value = md5("moodle-mcp-dev-$user->username");
    if (!$DB->record_exists('external_tokens', ['token' => $value])) {
        $DB->insert_record('external_tokens', (object) [
            'token' => $value, 'privatetoken' => null, 'tokentype' => EXTERNAL_TOKEN_PERMANENT, 'userid' => $user->id,
            'externalserviceid' => $DB->get_field('external_services', 'id', ['shortname' => 'mcp_dev'], MUST_EXIST),
            'contextid' => context_system::instance()->id, 'creatorid' => $user->id, 'timecreated' => time(), 'name' => "dev-$user->username",
        ]);
    }
    return $value;
}

// ---------------------------------------------------------------------------------------------------
// The answer key. Everything here is read from the database, or asked of Moodle's rules on visibility.
// ---------------------------------------------------------------------------------------------------

final class answer_key {
    /** @var stdClass[] Demo courses by id. */
    private array $courses;
    /** @var string[] Usernames by user id. */
    private array $usernames;
    private readonly int $now;

    public function __construct() {
        global $DB;
        $this->now = time();
        $this->courses = $DB->get_records_select('course', $DB->sql_like('idnumber', '?'), [COURSE_PREFIX . '%'], 'id');
        $this->usernames = $DB->get_records_menu('user', ['deleted' => 0], 'id', 'id, username');
    }

    public function read(): array {
        global $CFG;
        return [
            'url' => $CFG->wwwroot, 'generated' => $this->time($this->now), 'timezone' => core_date::get_server_timezone(), 'password' => PASSWORD,
            'definitions' => [
                'overdue' => 'visible to the student, takes submissions, last date (own extension or else due date) has passed, nothing submitted (a draft is not)',
                'due_this_week' => 'the same, but the last date lies within the next seven days',
                'not_submitted' => 'active students whose latest attempt is not in the state "submitted"',
                'needs_grading' => 'submitted, and not graded since it was last changed',
                'grade' => 'final grade in the gradebook, in points of "max"; hidden ones must not reach the student',
            ],
            'areas' => $this->areas(), 'people' => $this->people(), 'courses' => $this->courses(), 'cohorts' => $this->cohorts(),
            'answers' => [
                'assignments' => $this->assignments(), 'students' => $this->students(), 'quizzes' => $this->quizzes(), 'forums' => $this->forums(),
                'conversations' => $this->conversations(), 'events' => $this->events(), 'reports' => $this->reports(),
            ],
        ];
    }

    private function time(int|string|null $time): ?string {
        return $time ? date(DATE_ATOM, (int) $time) : null;
    }

    private function number(string|float|null $value): ?float {
        return $value === null ? null : round((float) $value, 2);
    }

    /** @return string[] Usernames of active students. */
    private function active_students(int $courseid): array {
        global $DB;
        return array_values($DB->get_fieldset_sql("SELECT DISTINCT u.username FROM {user} u
            JOIN {user_enrolments} ue ON ue.userid = u.id JOIN {enrol} e ON e.id = ue.enrolid
            JOIN {context} c ON c.instanceid = e.courseid AND c.contextlevel = " . CONTEXT_COURSE . "
            JOIN {role_assignments} ra ON ra.contextid = c.id AND ra.userid = u.id JOIN {role} r ON r.id = ra.roleid
            WHERE e.courseid = ? AND r.shortname = 'student' AND u.suspended = 0 AND u.deleted = 0 AND ue.status = 0
            ORDER BY u.username", [$courseid]));
    }

    private function areas(): array {
        $areas = [];
        foreach (AREAS as $area => $shortname) {
            $course = array_values(array_filter($this->courses, fn($course) => $course->shortname === $shortname))[0] ?? null;
            if ($course) {
                $areas[$area] = ['course_id' => (int) $course->id, 'shortname' => $shortname, 'name' => $course->fullname] + $this->staff($course->id)
                    + ['students' => $this->active_students($course->id)];
            }
        }
        return $areas;
    }

    private function staff(int $courseid): array {
        global $DB;
        $rows = $DB->get_records_sql("SELECT ra.id, u.username, r.shortname FROM {role_assignments} ra JOIN {user} u ON u.id = ra.userid
            JOIN {role} r ON r.id = ra.roleid JOIN {context} c ON c.id = ra.contextid
            WHERE c.contextlevel = ? AND c.instanceid = ? AND r.shortname <> 'student' ORDER BY u.username", [CONTEXT_COURSE, $courseid]);
        $named = fn(string $role) => array_values(array_column(array_filter($rows, fn($row) => $row->shortname === $role), 'username'));
        return ['teachers' => $named('editingteacher'), 'tutors' => $named('teacher')];
    }

    private function people(): array {
        global $DB;
        $people = [];
        $usernames = ['admin', ...array_keys(TEACHERS + TUTORS + MANAGERS + STUDENTS)];
        foreach ($usernames as $username) {
            $user = $DB->get_record('user', ['username' => $username, 'deleted' => 0]);
            if (!$user) {
                continue; // A tester deleted this person.
            }
            $courses = $DB->get_records_sql("SELECT ra.id, co.shortname AS course, r.shortname AS role FROM {role_assignments} ra
                JOIN {role} r ON r.id = ra.roleid JOIN {context} c ON c.id = ra.contextid AND c.contextlevel = ?
                JOIN {course} co ON co.id = c.instanceid WHERE ra.userid = ? ORDER BY co.shortname", [CONTEXT_COURSE, $user->id]);
            $people[$username] = [
                'id' => (int) $user->id, 'name' => fullname($user), 'email' => $user->email, 'department' => $user->department,
                'role' => match (true) {
                    $username === 'admin' => 'admin', isset(TEACHERS[$username]) => 'teacher', isset(TUTORS[$username]) => 'tutor',
                    isset(MANAGERS[$username]) => 'manager', default => 'student',
                },
                'suspended' => (bool) $user->suspended, 'courses' => (object) array_column($courses, 'role', 'course'),
                'token' => token($user), 'password' => $username === 'admin' ? 'Admin123!' : PASSWORD,
            ];
        }
        return $people;
    }

    private function courses(): array {
        global $DB;
        $answers = [];
        foreach ($this->courses as $course) {
            $activities = [];
            foreach (get_fast_modinfo($course->id, get_admin()->id)->get_cms() as $cm) {
                $activities[] = ['cmid' => (int) $cm->id, 'type' => $cm->modname, 'name' => $cm->get_formatted_name(), 'section' => $cm->sectionnum,
                    'hidden' => !$cm->visible || !$cm->get_section_info()->visible, 'restricted' => $cm->availability !== null || $cm->get_section_info()->availability !== null,
                    'completion' => ['none', 'manual', 'automatic'][$cm->completion]];
            }
            $groups = [];
            foreach (groups_get_all_groups($course->id) as $group) {
                $members = $DB->get_fieldset_sql('SELECT u.username FROM {groups_members} gm JOIN {user} u ON u.id = gm.userid WHERE gm.groupid = ? ORDER BY u.username', [$group->id]);
                $groups[$group->name] = ['id' => (int) $group->id, 'members' => $members];
            }
            $groupings = [];
            foreach (groups_get_all_groupings($course->id) as $grouping) {
                $groupings[$grouping->name] = array_values(array_column(groups_get_all_groups($course->id, 0, $grouping->id), 'name'));
            }
            $answers[$course->shortname] = [
                'course_id' => (int) $course->id, 'name' => $course->fullname, 'category' => $DB->get_field('course_categories', 'name', ['id' => $course->category]),
                'visible' => (bool) $course->visible, 'starts' => $this->time($course->startdate), 'ends' => $this->time($course->enddate),
            ] + $this->staff($course->id) + [
                'students' => $this->active_students($course->id),
                'sections' => array_values(array_map(fn($section) => ['number' => $section->sectionnum, 'name' => $section->name, 'hidden' => !$section->visible,
                    'restricted' => $section->availability !== null], get_fast_modinfo($course->id)->get_section_info_all())),
                'activities' => $activities, 'groups' => (object) $groups, 'groupings' => (object) $groupings,
            ];
        }
        return $answers;
    }

    private function cohorts(): array {
        global $DB;
        $answers = [];
        foreach ($DB->get_records_select('cohort', $DB->sql_like('idnumber', '?'), ['DEMO-%'], 'id') as $cohort) {
            $answers[$cohort->name] = ['id' => (int) $cohort->id, 'idnumber' => $cohort->idnumber, 'visible' => (bool) $cohort->visible,
                'members' => $DB->get_fieldset_sql('SELECT u.username FROM {cohort_members} cm JOIN {user} u ON u.id = cm.userid WHERE cm.cohortid = ? ORDER BY u.username', [$cohort->id])];
        }
        return $answers;
    }

    /** What each active student has done in an assignment. */
    private function submissions(stdClass $assign, string $username): array {
        global $DB;
        $userid = array_search($username, $this->usernames);
        $groupid = 0;
        if ($assign->teamsubmission) {
            $groups = groups_get_all_groups($assign->course, $userid, $assign->teamsubmissiongroupingid);
            $groupid = count($groups) === 1 ? (int) reset($groups)->id : 0;
        }
        $submission = $DB->get_record('assign_submission', ['assignment' => $assign->id, 'latest' => 1, 'groupid' => $groupid, 'userid' => $assign->teamsubmission ? 0 : $userid]);
        $flags = $DB->get_record('assign_user_flags', ['assignment' => $assign->id, 'userid' => $userid]);
        $attempt = $submission->attemptnumber ?? 0;
        $grade = $DB->get_record('assign_grades', ['assignment' => $assign->id, 'userid' => $userid, 'attemptnumber' => $attempt]);
        $graded = $grade && $grade->grade !== null && $grade->grade >= 0;
        $last = (int) ($flags->extensionduedate ?? 0) ?: (int) $assign->duedate;
        $submitted = ($submission->status ?? '') === ASSIGN_SUBMISSION_STATUS_SUBMITTED;
        return [
            'state' => ($submission->status ?? 'new') === 'new' ? 'nothing' : $submission->status,
            'attempt' => $attempt + 1, 'submitted_at' => $submitted ? $this->time($submission->timemodified) : null,
            'late' => $submitted && $last && $submission->timemodified > $last,
            'extension' => $this->time($flags->extensionduedate ?? 0),
            'grade' => $graded ? $this->number($grade->grade) : null,
            'workflow' => $assign->markingworkflow ? (($flags->workflowstate ?? '') ?: 'notmarked') : null,
            'needs_grading' => $submitted && (!$graded || $submission->timemodified >= $grade->timemodified),
            'last_date' => $last,
        ];
    }

    private function takes_submissions(stdClass $assign): bool {
        global $DB;
        return $DB->record_exists_select('assign_plugin_config', "assignment = ? AND subtype = 'assignsubmission' AND name = 'enabled' AND "
            . "plugin IN ('onlinetext', 'file') AND " . $DB->sql_compare_text('value') . " = '1'", [$assign->id]);
    }

    private function assignments(): array {
        global $DB;
        $answers = [];
        foreach ($this->courses as $course) {
            foreach ($DB->get_records('assign', ['course' => $course->id], 'id') as $assign) {
                $cm = get_coursemodule_from_instance('assign', $assign->id, $course->id, false, MUST_EXIST);
                $method = $DB->get_field_sql('SELECT ga.activemethod FROM {grading_areas} ga JOIN {context} c ON c.id = ga.contextid
                    WHERE c.contextlevel = ? AND c.instanceid = ?', [CONTEXT_MODULE, $cm->id]);
                $students = [];
                foreach ($this->active_students($course->id) as $username) {
                    $students[$username] = $this->submissions($assign, $username);
                    unset($students[$username]['last_date']);
                }
                $where = fn(callable $test): array => array_keys(array_filter($students, $test));
                $takes = $this->takes_submissions($assign);
                $scale = $assign->grade < 0 ? $DB->get_field('scale', 'scale', ['id' => -$assign->grade]) : null;
                $answers["$course->shortname: $assign->name"] = [
                    'cmid' => (int) $cm->id, 'due' => $this->time($assign->duedate), 'graded_with' => $method ?: ($scale ? 'scale' : 'points'),
                    'max' => $scale ? null : $this->number($assign->grade), 'scale' => $scale, 'team' => (bool) $assign->teamsubmission, 'takes_submissions' => $takes,
                    'not_submitted' => $takes ? $where(fn($row) => $row['state'] !== 'submitted') : [],
                    'drafts' => $where(fn($row) => $row['state'] === 'draft'), 'late' => $where(fn($row) => $row['late']),
                    'reopened' => $where(fn($row) => $row['state'] === 'reopened'), 'extended' => $where(fn($row) => $row['extension']),
                    'needs_grading' => $where(fn($row) => $row['needs_grading']), 'students' => $students,
                ];
            }
        }
        return $answers;
    }

    private function students(): array {
        global $DB;
        $answers = [];
        foreach (array_keys(STUDENTS) as $username) {
            $userid = array_search($username, $this->usernames);
            if ($userid === false || $username === SUSPENDED) {
                continue;
            }
            $answer = ['overdue' => [], 'due_this_week' => [], 'quizzes_closing_this_week' => [], 'grades' => [], 'completed' => [], 'courses_completed' => [],
                'must_not_see' => []];
            foreach ($this->courses as $course) {
                if (!in_array($username, $this->active_students($course->id))) {
                    continue;
                }
                if (!$course->visible) {
                    $answer['must_not_see'][] = ['course' => $course->shortname, 'what' => 'the whole course', 'why' => 'hidden course'];
                    continue;
                }
                $modinfo = get_fast_modinfo($course->id, $userid);
                foreach ($modinfo->get_cms() as $cm) {
                    if (!$cm->uservisible) {
                        $section = $cm->get_section_info();
                        $answer['must_not_see'][] = ['course' => $course->shortname, 'cmid' => (int) $cm->id, 'what' => $cm->name, 'why' => match (true) {
                            !$section->visible => 'hidden section', !$cm->visible => 'hidden activity', !$section->available => 'section not open yet',
                            default => 'restricted: only its name and the condition may show',
                        }];
                    }
                }
                $this->read_deadlines($answer, $course, $modinfo, $username);
                $this->read_grades($answer, $course, $userid);
                foreach ($DB->get_records_sql('SELECT cm.id FROM {course_modules} cm JOIN {course_modules_completion} c ON c.coursemoduleid = cm.id
                    WHERE cm.course = ? AND c.userid = ? AND c.completionstate > 0 ORDER BY cm.id', [$course->id, $userid]) as $row) {
                    $answer['completed'][] = ['course' => $course->shortname, 'cmid' => (int) $row->id, 'name' => $modinfo->get_cm($row->id)->name];
                }
                if ($DB->record_exists_select('course_completions', 'course = ? AND userid = ? AND timecompleted > 0', [$course->id, $userid])) {
                    $answer['courses_completed'][] = $course->shortname;
                }
            }
            $answers[$username] = $answer;
        }
        return $answers;
    }

    private function read_deadlines(array &$answer, stdClass $course, course_modinfo $modinfo, string $username): void {
        global $DB;
        foreach ($modinfo->get_instances_of('assign') as $cm) {
            $assign = $DB->get_record('assign', ['id' => $cm->instance], '*', MUST_EXIST);
            $row = $this->submissions($assign, $username);
            if (!$cm->uservisible || !$row['last_date'] || $row['state'] === 'submitted' || !$this->takes_submissions($assign)) {
                continue;
            }
            $kind = $row['last_date'] < $this->now ? 'overdue' : ($row['last_date'] < $this->now + WEEKSECS ? 'due_this_week' : null);
            if ($kind) {
                $answer[$kind][] = ['course' => $course->shortname, 'cmid' => (int) $cm->id, 'name' => $cm->name, 'due' => $this->time($row['last_date']), 'state' => $row['state']];
            }
        }
        $userid = array_search($username, $this->usernames);
        foreach ($modinfo->get_instances_of('quiz') as $cm) {
            $closes = (int) ($DB->get_field('quiz_overrides', 'timeclose', ['quiz' => $cm->instance, 'userid' => $userid]) ?: $DB->get_field('quiz', 'timeclose', ['id' => $cm->instance]));
            $finished = $DB->record_exists('quiz_attempts', ['quiz' => $cm->instance, 'userid' => $userid, 'state' => 'finished']);
            if ($cm->uservisible && !$finished && $closes > $this->now && $closes < $this->now + WEEKSECS) {
                $answer['quizzes_closing_this_week'][] = ['course' => $course->shortname, 'cmid' => (int) $cm->id, 'name' => $cm->name, 'closes' => $this->time($closes)];
            }
        }
    }

    private function read_grades(array &$answer, stdClass $course, int $userid): void {
        global $DB;
        foreach ($DB->get_records_sql('SELECT g.id, i.id AS itemid, i.itemtype, i.itemname, i.iteminstance, i.itemmodule, i.gradetype, i.scaleid, i.hidden AS itemhidden,
                g.hidden, g.finalgrade, g.rawgrademax, g.overridden, g.feedback
            FROM {grade_items} i JOIN {grade_grades} g ON g.itemid = i.id WHERE i.courseid = ? AND g.userid = ? AND g.finalgrade IS NOT NULL ORDER BY i.sortorder', [$course->id, $userid]) as $row) {
            $scale = $row->scaleid && $row->gradetype == GRADE_TYPE_SCALE ? explode(',', $DB->get_field('scale', 'scale', ['id' => $row->scaleid])) : null;
            $hidden = (new grade_grade(['id' => $row->id]))->is_hidden();
            $name = match ($row->itemtype) {
                'course' => 'Course total', 'category' => 'Total of ' . $DB->get_field('grade_categories', 'fullname', ['id' => $row->iteminstance]), default => $row->itemname,
            };
            $grade = ['course' => $course->shortname, 'item' => $name, 'grade' => $this->number($row->finalgrade), 'max' => $this->number($row->rawgrademax),
                'shown_as' => $scale ? trim($scale[(int) $row->finalgrade - 1]) : null, 'overridden' => $row->overridden > 0, 'hidden' => $hidden,
                'feedback' => $row->feedback === null ? null : trim(strip_tags($row->feedback))];
            $answer['grades'][] = $grade;
            if ($hidden) {
                $answer['must_not_see'][] = ['course' => $course->shortname, 'what' => "the grade of $name", 'why' => 'hidden grade'];
            }
        }
        foreach ($DB->get_records_sql("SELECT a.id, a.name, f.workflowstate, g.grade FROM {assign} a JOIN {assign_user_flags} f ON f.assignment = a.id
            JOIN {assign_grades} g ON g.assignment = a.id AND g.userid = f.userid
            WHERE a.course = ? AND f.userid = ? AND a.markingworkflow = 1 AND f.workflowstate <> 'released'", [$course->id, $userid]) as $row) {
            $answer['must_not_see'][] = ['course' => $course->shortname, 'what' => "the grade and feedback of $row->name", 'why' => "marking workflow: $row->workflowstate"];
        }
    }

    private function quizzes(): array {
        global $DB;
        $answers = [];
        foreach ($this->courses as $course) {
            foreach ($DB->get_records('quiz', ['course' => $course->id], 'id') as $quiz) {
                $questions = $DB->get_records_sql("SELECT s.slot, q.name, q.qtype, s.maxmark FROM {quiz_slots} s
                    JOIN {question_references} r ON r.itemid = s.id AND r.component = 'mod_quiz' AND r.questionarea = 'slot'
                    JOIN {question_versions} v ON v.questionbankentryid = r.questionbankentryid JOIN {question} q ON q.id = v.questionid
                    WHERE s.quizid = ? ORDER BY s.slot", [$quiz->id]);
                $attempts = [];
                foreach ($DB->get_records('quiz_attempts', ['quiz' => $quiz->id, 'preview' => 0], 'userid, attempt') as $attempt) {
                    $unmarked = $DB->count_records_sql("SELECT COUNT(1) FROM {question_attempts} qa JOIN {question_attempt_steps} s ON s.questionattemptid = qa.id
                        WHERE qa.questionusageid = ? AND s.state = 'needsgrading' AND s.sequencenumber = (SELECT MAX(sequencenumber) FROM {question_attempt_steps} WHERE questionattemptid = qa.id)", [$attempt->uniqueid]);
                    $attempts[] = ['attempt_id' => (int) $attempt->id, 'student' => $this->usernames[$attempt->userid] ?? null, 'number' => (int) $attempt->attempt,
                        'state' => $attempt->state, 'finished' => $this->time($attempt->timefinish), 'marks' => $this->number($attempt->sumgrades),
                        'grade' => $attempt->sumgrades === null ? null : $this->number($attempt->sumgrades * $quiz->grade / $quiz->sumgrades), 'answers_to_mark' => $unmarked];
                }
                $final = [];
                foreach ($DB->get_records('quiz_grades', ['quiz' => $quiz->id]) as $grade) {
                    $final[$this->usernames[$grade->userid] ?? $grade->userid] = $this->number($grade->grade);
                }
                ksort($final);
                $answers["$course->shortname: $quiz->name"] = [
                    'cmid' => (int) get_coursemodule_from_instance('quiz', $quiz->id, $course->id, false, MUST_EXIST)->id, 'opens' => $this->time($quiz->timeopen), 'closes' => $this->time($quiz->timeclose),
                    'max_grade' => $this->number($quiz->grade), 'max_marks' => $this->number($quiz->sumgrades), 'attempts_allowed' => (int) $quiz->attempts ?: 'unlimited',
                    'questions' => array_values(array_map(fn($question) => ['slot' => (int) $question->slot, 'name' => $question->name, 'type' => $question->qtype, 'marks' => $this->number($question->maxmark)], $questions)),
                    'final_grades' => (object) $final, 'attempts' => $attempts,
                ];
            }
        }
        return $answers;
    }

    private function forums(): array {
        global $DB;
        $answers = [];
        foreach ($this->courses as $course) {
            foreach ($DB->get_records('forum', ['course' => $course->id], 'id') as $forum) {
                $cm = get_coursemodule_from_instance('forum', $forum->id, $course->id, false, MUST_EXIST);
                $discussions = [];
                foreach ($DB->get_records('forum_discussions', ['forum' => $forum->id], 'timemodified DESC') as $discussion) {
                    $posts = $DB->get_records('forum_posts', ['discussion' => $discussion->id], 'id', 'id, parent, userid, privatereplyto');
                    $depth = function ($post) use (&$depth, $posts): int {
                        return $post->parent ? 1 + $depth($posts[$post->parent]) : 0;
                    };
                    $discussions[] = ['discussion_id' => (int) $discussion->id, 'subject' => $discussion->name, 'by' => $this->usernames[$discussion->userid] ?? null,
                        'group' => $discussion->groupid > 0 ? groups_get_group_name($discussion->groupid) : null, 'posts' => count($posts), 'deepest_reply' => max(array_map($depth, $posts)),
                        'private_replies' => array_values(array_map(fn($post) => ['post_id' => (int) $post->id, 'from' => $this->usernames[$post->userid], 'only_for' => $this->usernames[$post->privatereplyto]],
                            array_filter($posts, fn($post) => $post->privatereplyto > 0)))];
                }
                $answers["$course->shortname: $forum->name"] = ['cmid' => (int) $cm->id, 'type' => $forum->type, 'separate_groups' => $cm->groupmode == SEPARATEGROUPS,
                    'discussions' => count($discussions), 'list' => $discussions];
            }
        }
        return $answers;
    }

    private function conversations(): array {
        global $DB;
        $answers = [];
        foreach (conversations() as [$usernames]) {
            $ids = array_map(fn($username) => (int) array_search($username, $this->usernames), $usernames);
            $id = \core_message\api::get_conversation_between_users($ids);
            if (!$id) {
                continue;
            }
            $messages = $DB->get_records('messages', ['conversationid' => $id], 'timecreated, id');
            $unread = [];
            foreach ($ids as $number => $userid) {
                $unread[$usernames[$number]] = $DB->count_records_sql('SELECT COUNT(1) FROM {messages} m LEFT JOIN {message_user_actions} a
                    ON a.messageid = m.id AND a.userid = ? AND a.action = ? WHERE m.conversationid = ? AND m.useridfrom <> ? AND a.id IS NULL',
                    [$userid, \core_message\api::MESSAGE_ACTION_READ, $id, $userid]);
            }
            $answers[] = ['conversation_id' => (int) $id, 'between' => $usernames, 'unread' => $unread, 'messages' => array_values(array_map(
                fn($message) => ['from' => $this->usernames[$message->useridfrom], 'at' => $this->time($message->timecreated), 'text' => $message->smallmessage], $messages))];
        }
        return $answers;
    }

    private function events(): array {
        global $DB;
        [$in, $params] = $DB->get_in_or_equal(array_keys($this->courses), SQL_PARAMS_QM, 'c', true, 0);
        $rows = $DB->get_records_select('event', "(modulename = '' OR modulename IS NULL) AND (courseid $in OR uuid LIKE 'demo-%')", $params, 'timestart');
        return array_values(array_map(fn($event) => ['event_id' => (int) $event->id, 'name' => $event->name, 'type' => $event->eventtype,
            'course' => $this->courses[$event->courseid]->shortname ?? null, 'group' => $event->groupid ? groups_get_group_name($event->groupid) : null,
            'person' => $event->eventtype === 'user' ? $this->usernames[$event->userid] : null, 'starts' => $this->time($event->timestart),
            'minutes' => (int) ($event->timeduration / MINSECS)], $rows));
    }

    private function reports(): array {
        global $DB;
        $people = $DB->count_records_select('user', 'deleted = 0 AND id <> ?', [guest_user()->id]);
        $answers = [];
        foreach (reports() as $name => [, , [$audience, $config]]) {
            $id = $DB->get_field('reportbuilder_report', 'id', ['name' => $name]);
            if ($id) {
                $answers[$name] = ['report_id' => (int) $id, 'rows' => $name === 'Student directory' ? $people
                    // Moodle also lists each enrolment method that nobody used, as a row without a person.
                    : $DB->count_records_sql('SELECT COUNT(1) FROM {enrol} e LEFT JOIN {user_enrolments} ue ON ue.enrolid = e.id'),
                    'audience' => isset($config['users']) ? array_map(fn($id) => $this->usernames[$id], $config['users']) : 'managers'];
            }
        }
        return $answers;
    }
}

// ---------------------------------------------------------------------------------------------------

$fresh = in_array('--fresh', $argv, true);
if ($unknown = array_diff(array_slice($argv, 1), ['--fresh', '--'])) {
    progress('Unknown argument: ' . implode(' ', $unknown));
    exit(2);
}
if (!$DB->record_exists('external_services', ['shortname' => 'mcp_dev'])) {
    progress('Run npm run moodle:setup first.');
    exit(2);
}
\core\session\manager::set_user(get_admin());
try {
    progress('people, categories and cohorts');
    make_people($fresh);
    make_categories();
    make_cohorts($fresh);
    progress('courses');
    foreach (COURSES as $shortname => $build) {
        course_once($shortname, $fresh, $build);
    }
    progress('messages, events and reports');
    make_messages($fresh);
    make_events($fresh);
    make_reports($fresh);
    // Moodle works out who has completed a course in the background; do it now, so that the answers are final.
    // It only looks at what was completed before the current second.
    sleep(1);
    (new \core\task\completion_regular_task())->execute();
    progress('answer key');
    $key = json_encode((new answer_key())->read(), JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
} catch (Throwable $e) {
    fwrite(STDERR, ob_get_clean() . "\n" . get_class($e) . ": {$e->getMessage()} " . ($e->debuginfo ?? '') . "\n{$e->getFile()}:{$e->getLine()}\n{$e->getTraceAsString()}\n");
    exit(1);
}
ob_end_clean();
echo $key, "\n";
