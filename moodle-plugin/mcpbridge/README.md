# MCP bridge (local_mcpbridge)

A Moodle plugin for the Moodle MCP server. Core Moodle cannot create activities or questions, list
roles or describe its functions over web services. This plugin adds external functions for that. It
stores no data and has no pages of its own. It supports Moodle 4.5 to 5.3 and has been tested on 5.3.

## Install

1. Copy this directory to `local/mcpbridge` in your Moodle, or to `public/local/mcpbridge` in Moodle
   5.1 and later. The directory must be called `mcpbridge`.
2. Run `php admin/cli/upgrade.php`, or open _Site administration_ in a browser and follow the upgrade.
3. Make the functions available to the MCP server's user, in one of two ways:
   - In _Site administration > Server > Web services > External services_, add the
     `local_mcpbridge_*` functions to the service the server already uses. This is what you want in
     most cases, because a token belongs to one service.
   - Or enable the service **MCP bridge** (`local_mcpbridge`), which holds only these functions, and
     create a token for it. It is disabled after installation.

A new service or token gives nobody more power: every function checks the same capabilities as the
Moodle page that does the same work.

## Functions

| Function (`local_mcpbridge_…`) | Needs | Same checks as |
| --- | --- | --- |
| `describe_functions` | a login | nothing: returns schemas only |
| `create_activity` | `moodle/course:manageactivities`, `mod/…:addinstance` | `course/modedit.php` |
| `update_activity` | `moodle/course:manageactivities` | `course/modedit.php` |
| `get_activity_settings` | `moodle/course:manageactivities` | `course/modedit.php` |
| `import_questions` | `moodle/question:add`; `moodle/question:managecategory` for a new category | `question/bank/importquestions/import.php` |
| `add_quiz_questions` | `mod/quiz:manage` and the right to use each question | `mod/quiz/edit.php` |
| `list_roles` | `moodle/role:assign` | `admin/roles/assign.php` |
| `list_enrolment_methods` | `moodle/course:enrolreview` | `enrol/instances.php` |

## Activities

`create_activity` and `update_activity` fill in the activity's own settings form and submit it, as a
browser would. Defaults, validation and locked settings are therefore Moodle's own, and settings you
do not mention keep their values. Options are named after the form's fields. An unknown name is
refused with the list of valid ones.

- Dates are Unix times; 0 switches a date off. A year that the form does not offer, usually one after
  2050, is refused. A new activity has only the dates you give it, although
  Moodle's form would suggest some.
- Durations are in seconds, checkboxes 1 or 0. Files are given as the item id of a draft area.
- `grade` is the maximum grade, or the negative id of a scale. If there are grades already, also give
  `grade[modgrade_rescalegrades]` as `yes` or `no`.
- Numbered options such as `option[5]` exist as often as `option_repeats` says.
- `availabilityconditionsjson` holds the access restrictions as Moodle stores them. What Moodle cannot
  read is refused.
- Activities that have no place on the course page, such as question banks, go into section 0.
- `get_activity_settings` names password settings without revealing them.
- `update_activity` refuses changes that would delete the work of students: emptying an option of a choice
  that somebody has chosen, a new SCORM package after attempts, and an external tool with grades that stops
  accepting them. Make these in a browser.
- SCORM, IMS, H5P and file activities need a package or file in a draft area. External tools need a
  tool type in the course. Subsections can be created but not updated.
- Saving a BigBlueButton activity gives it a new guest link and password, as it does in the browser.
