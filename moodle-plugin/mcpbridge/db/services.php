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

/**
 * External functions and the service that offers them.
 *
 * @package    local_mcpbridge
 * @copyright  2026 Moodle MCP Server contributors
 * @license    https://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */

defined('MOODLE_INTERNAL') || die();

$functions = [
    'local_mcpbridge_describe_functions' => [
        'classname' => 'local_mcpbridge\external\describe_functions',
        'description' => 'Describe the parameters and results of external functions of this site.',
        'type' => 'read',
    ],
    'local_mcpbridge_create_activity' => [
        'classname' => 'local_mcpbridge\external\create_activity',
        'description' => 'Create an activity or resource in a course section, with Moodle\'s defaults for every setting not given.',
        'type' => 'write',
        'capabilities' => 'moodle/course:manageactivities',
    ],
    'local_mcpbridge_update_activity' => [
        'classname' => 'local_mcpbridge\external\update_activity',
        'description' => 'Change some settings of an activity and keep all others.',
        'type' => 'write',
        'capabilities' => 'moodle/course:manageactivities',
    ],
    'local_mcpbridge_get_activity_settings' => [
        'classname' => 'local_mcpbridge\external\get_activity_settings',
        'description' => 'List the settings of an activity that can be changed, with their current values.',
        'type' => 'read',
        'capabilities' => 'moodle/course:manageactivities',
    ],
    'local_mcpbridge_import_questions' => [
        'classname' => 'local_mcpbridge\external\import_questions',
        'description' => 'Import questions in GIFT or Moodle XML format into the question bank of a quiz or question bank activity.',
        'type' => 'write',
        'capabilities' => 'moodle/question:add',
    ],
    'local_mcpbridge_add_quiz_questions' => [
        'classname' => 'local_mcpbridge\external\add_quiz_questions',
        'description' => 'Add existing questions to a quiz that nobody has attempted yet.',
        'type' => 'write',
        'capabilities' => 'mod/quiz:manage',
    ],
    'local_mcpbridge_list_roles' => [
        'classname' => 'local_mcpbridge\external\list_roles',
        'description' => 'List the roles of the site and whether the caller may assign them in a course, or in the whole site.',
        'type' => 'read',
        'capabilities' => 'moodle/role:assign',
    ],
    'local_mcpbridge_list_enrolment_methods' => [
        'classname' => 'local_mcpbridge\external\list_enrolment_methods',
        'description' => 'List all enrolment methods of a course, including manual and disabled ones.',
        'type' => 'read',
        'capabilities' => 'moodle/course:enrolreview',
    ],
];

$services = [
    'MCP bridge' => [
        'shortname' => 'local_mcpbridge',
        'functions' => array_merge(['core_webservice_get_site_info'], array_keys($functions)),
        'restrictedusers' => 0,
        'enabled' => 0,
    ],
];
