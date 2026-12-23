<?php
// SPDX-License-Identifier: GPL-3.0-or-later
// Enables web services on the dev site and creates a predictable data set.
// Prints a JSON manifest (tokens, ids). Safe to run repeatedly.
define('CLI_SCRIPT', true);
require('/var/www/html/config.php');
require_once($CFG->libdir . '/testing/generator/lib.php');
require_once($CFG->dirroot . '/webservice/lib.php');
require_once($CFG->dirroot . '/mod/assign/locallib.php');

const PASSWORD = 'Passw0rd!';
const USERS = [
    'manager1' => 'manager', 'teacher1' => 'editingteacher', 'tutor1' => 'teacher',
    'student1' => 'student', 'student2' => 'student', 'student3' => 'student',
];

\core\session\manager::set_user(get_admin());
$gen = new testing_data_generator();
$system = context_system::instance();
$skipped = [];

// Web services: REST only, one service that contains every registered function.
set_config('enablewebservices', 1);
set_config('webserviceprotocols', 'rest');
$userrole = $DB->get_field('role', 'id', ['shortname' => 'user'], MUST_EXIST);
assign_capability('webservice/rest:use', CAP_ALLOW, $userrole, $system->id, true);
$service = $DB->get_record('external_services', ['shortname' => 'mcp_dev']);
if (!$service) {
    $id = (new webservice())->add_external_service((object) [
        'name' => 'MCP development (all functions)', 'shortname' => 'mcp_dev', 'enabled' => 1,
        'restrictedusers' => 0, 'downloadfiles' => 1, 'uploadfiles' => 1,
    ]);
    $service = $DB->get_record('external_services', ['id' => $id], '*', MUST_EXIST);
}
$have = $DB->get_fieldset_select('external_services_functions', 'functionname', 'externalserviceid = ?', [$service->id]);
$all = $DB->get_fieldset_select('external_functions', 'name', '1 = 1');
foreach (array_diff($all, $have) as $name) {
    (new webservice())->add_external_function_to_service($name, $service->id);
}

// Fixed, obviously fake tokens so tests need no manual setup.
$token = function (int $userid, string $username) use ($DB, $service, $system): string {
    $value = md5("moodle-mcp-dev-$username");
    if (!$DB->record_exists('external_tokens', ['token' => $value])) {
        $DB->insert_record('external_tokens', (object) [
            'token' => $value, 'privatetoken' => null, 'tokentype' => EXTERNAL_TOKEN_PERMANENT,
            'userid' => $userid, 'externalserviceid' => $service->id, 'contextid' => $system->id,
            'creatorid' => $userid, 'timecreated' => time(), 'name' => "dev-$username",
        ]);
    }
    return $value;
};

$users = [];
foreach (USERS as $username => $role) {
    $users[$username] = $DB->get_record('user', ['username' => $username]) ?: $gen->create_user([
        'username' => $username, 'password' => PASSWORD, 'email' => "$username@example.com",
        'firstname' => ucfirst(rtrim($username, '0..9')), 'lastname' => 'Example ' . substr($username, -1),
    ]);
}
$managerrole = $DB->get_field('role', 'id', ['shortname' => 'manager'], MUST_EXIST);
role_assign($managerrole, $users['manager1']->id, $system->id);

$course = $DB->get_record('course', ['shortname' => 'MCP101']);
if (!$course) {
    $category = $gen->create_category(['name' => 'MCP Test Category', 'idnumber' => 'MCPCAT']);
    $course = $gen->create_course([
        'fullname' => 'Introduction to Testing', 'shortname' => 'MCP101', 'idnumber' => 'MCP101',
        'category' => $category->id, 'numsections' => 4, 'enablecompletion' => 1,
        'summary' => 'Seeded course with one of every activity.',
    ]);
    $gen->create_course(['fullname' => 'Empty Course', 'shortname' => 'MCP102', 'category' => $category->id]);
    foreach (USERS as $username => $role) {
        if ($role !== 'manager') {
            $gen->enrol_user($users[$username]->id, $course->id, $role);
        }
    }
    $group = $gen->create_group(['courseid' => $course->id, 'name' => 'Group A']);
    $gen->create_group_member(['groupid' => $group->id, 'userid' => $users['student1']->id]);
    $gen->create_group(['courseid' => $course->id, 'name' => 'Group B']);
    $gen->create_cohort(['name' => 'Seed cohort', 'idnumber' => 'MCPCOHORT']);

    $modules = [];
    foreach (core_component::get_plugin_list('mod') as $modname => $unused) {
        try {
            $options = ['course' => $course->id, 'name' => "Seed $modname", 'section' => 1];
            if ($modname === 'assign') {
                $options += [
                    'assignsubmission_onlinetext_enabled' => 1, 'assignsubmission_file_enabled' => 1,
                    'assignsubmission_file_maxfiles' => 3, 'assignsubmission_file_maxsizebytes' => 1048576,
                    'assignfeedback_comments_enabled' => 1, 'duedate' => time() + WEEKSECS, 'grade' => 100,
                ];
            } else if ($modname === 'quiz') {
                $options += ['grade' => 100, 'sumgrades' => 2, 'timeclose' => time() + 2 * WEEKSECS];
            }
            $modules[$modname] = $gen->create_module($modname, $options);
        } catch (Throwable $e) {
            $skipped["mod_$modname"] = $e->getMessage();
        }
    }

    // Content inside the activities, each step isolated so one failure is visible, not fatal.
    $step = function (string $name, callable $work) use (&$skipped) {
        try {
            $work();
        } catch (Throwable $e) {
            $skipped[$name] = $e->getMessage();
        }
        \core\session\manager::set_user(get_admin());
    };
    $step('forum content', function () use ($gen, $modules, $course, $users) {
        $forum = $gen->get_plugin_generator('mod_forum');
        $discussion = $forum->create_discussion([
            'course' => $course->id, 'forum' => $modules['forum']->id, 'userid' => $users['student1']->id,
            'name' => 'How do I submit?', 'message' => 'Where is the submit button?',
        ]);
        $forum->create_post([
            'discussion' => $discussion->id, 'userid' => $users['teacher1']->id,
            'parent' => $discussion->firstpost, 'message' => 'At the bottom of the assignment page.',
        ]);
    });
    $step('glossary content', function () use ($gen, $modules) {
        $gen->get_plugin_generator('mod_glossary')->create_content(
            $modules['glossary'], ['concept' => 'Oracle', 'definition' => 'Decides whether a test passed.']);
    });
    $step('assignment submissions', function () use ($gen, $modules, $users, $course) {
        $generator = $gen->get_plugin_generator('mod_assign');
        foreach (['student1', 'student2'] as $name) {
            \core\session\manager::set_user($users[$name]);
            $generator->create_submission([
                'cmid' => $modules['assign']->cmid, 'userid' => $users[$name]->id,
                'onlinetext' => "Submission by $name",
            ]);
        }
        \core\session\manager::set_user($users['teacher1']);
        $assign = new assign(context_module::instance($modules['assign']->cmid), null, $course);
        $assign->save_grade($users['student1']->id, (object) [
            'grade' => 85, 'attemptnumber' => -1, 'addattempt' => false, 'workflowstate' => '', 'applytoall' => 0,
            'assignfeedbackcomments_editor' => ['text' => 'Good work.', 'format' => FORMAT_HTML],
        ]);
    });
    $step('calendar event', function () use ($gen, $course, $users) {
        $gen->create_event(['name' => 'Office hours', 'eventtype' => 'course', 'courseid' => $course->id,
            'userid' => $users['teacher1']->id, 'timestart' => time() + DAYSECS]);
    });
    rebuild_course_cache($course->id);
}

// Quiz questions go through the GIFT importer: the question generator needs PHPUnit, which is not installed here.
$quiz = $DB->get_record('quiz', ['course' => $course->id, 'name' => 'Seed quiz']);
if ($quiz && !$DB->record_exists('quiz_slots', ['quizid' => $quiz->id])) {
    require_once($CFG->dirroot . '/mod/quiz/locallib.php');
    require_once($CFG->dirroot . '/question/format.php');
    require_once($CFG->dirroot . '/question/format/gift/format.php');
    $quiz->cmid = get_coursemodule_from_instance('quiz', $quiz->id, $course->id, false, MUST_EXIST)->id;
    $context = context_module::instance($quiz->cmid);
    $file = make_request_directory() . '/questions.gift';
    file_put_contents($file, "::Sky::The sky is blue.{T}\n\n::Sum::What is 2 + 2?{=4 =four}\n");
    $import = new qformat_gift();
    // Before Moodle 5.0 the getter could not create the category.
    $category = question_get_default_category($context->id, true) ?: question_make_default_categories([$context]);
    $import->setCategory($category);
    $import->setContexts([$context]);
    $import->setCourse($course);
    $import->setFilename($file);
    $import->setRealfilename('questions.gift');
    $import->setCatfromfile(false);
    $import->setContextfromfile(false);
    $import->setStoponerror(true);
    $import->set_display_progress(false);
    if ($import->importpreprocess() && $import->importprocess()) {
        foreach ($import->questionids as $questionid) {
            quiz_add_quiz_question($questionid, $quiz);
        }
        \mod_quiz\quiz_settings::create($quiz->id)->get_grade_calculator()->recompute_quiz_sumgrades();
    } else {
        $skipped['quiz questions'] = 'GIFT import failed';
    }
}

$tokens = ['admin' => $token(get_admin()->id, 'admin')];
foreach ($users as $username => $user) {
    $tokens[$username] = $token($user->id, $username);
}
$cms = $DB->get_records_sql_menu('SELECT cm.id, m.name FROM {course_modules} cm JOIN {modules} m ON m.id = cm.module
    WHERE cm.course = ? ORDER BY cm.id', [$course->id]);
echo json_encode([
    'url' => $CFG->wwwroot, 'service' => $service->shortname, 'functions' => count($all), 'tokens' => $tokens,
    'users' => array_map(fn($u) => (int) $u->id, $users), 'courseid' => (int) $course->id,
    'coursemodules' => $cms, 'skipped' => (object) $skipped,
], JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES), "\n";
