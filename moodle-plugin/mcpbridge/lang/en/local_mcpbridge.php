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
 * English strings.
 *
 * @package    local_mcpbridge
 * @copyright  2026 Moodle MCP Server contributors
 * @license    https://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */

defined('MOODLE_INTERNAL') || die();

$string['contenttoolarge'] = 'The questions are too large: at most {$a} bytes can be imported at once.';
$string['duplicateoption'] = 'The option "{$a}" was given more than once.';
$string['importfailed'] = 'No questions were imported. {$a}';
$string['invalidoptionvalue'] = 'Invalid value for the option "{$a->name}". Expected {$a->expected}.';
$string['invalidrestrictions'] = 'Moodle cannot read the access restrictions in the option "availabilityconditionsjson": {$a}. An example without restrictions is {"op":"&","c":[],"showc":[]}.';
$string['invalidsettings'] = 'Moodle did not accept these settings, so nothing was changed. {$a}';
$string['lockedoption'] = 'The option "{$a}" is locked for this activity or for this user, so it cannot be changed.';
$string['losesstudentwork'] = 'This change would delete answers, attempts or grades of students, so nothing was changed. If it is really intended, a teacher has to make it in the settings of the activity in a browser.';
$string['nosettingsform'] = 'A subsection has no settings of its own. Change the course section it stands for instead.';
$string['notaquestionbank'] = 'This activity is neither a quiz nor a question bank.';
$string['notaquiz'] = 'This activity is not a quiz.';
$string['notatoplevelquestion'] = 'Question {$a} is part of another question and cannot be added on its own.';
$string['onlysectionzero'] = 'An activity of the kind "{$a}" can only be created in section 0, because it is not shown on the course page.';
$string['pluginname'] = 'MCP bridge';
$string['privacy:metadata'] = 'The MCP bridge plugin stores no personal data. Its functions act through Moodle\'s own activities and question banks.';
$string['unknownoption'] = 'Unknown option "{$a->name}". The options of this activity are: {$a->available}. To get more numbered options, such as option[7], raise the matching option that ends in _repeats.';
$string['unknownquestions'] = 'There is no question with the id {$a}. Nothing was added.';
$string['unknownsection'] = 'This course has no section number {$a}.';
