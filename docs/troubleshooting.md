# Troubleshooting and limits

## When something does not work

Run `doctor` with the same settings as the server. It shows the site, the user, how many functions the
token has, why each missing tool is missing, and which functions the token lacks.

| What you see                             | What to do                                                                                                                                                                             |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Invalid token`                          | Copy the token again, and check that it belongs to this site                                                                                                                           |
| `Access control exception`               | The service is disabled or lacks `core_webservice_get_site_info`, the person is not authorised for it or lacks `webservice/rest:use`, or the token expired or excludes this IP address |
| A tool is missing: `access` or `toolset` | Raise `access`, or add the toolset                                                                                                                                                     |
| A tool is missing: `not_in_service`      | Add the functions that `doctor` lists to the external service in Moodle                                                                                                                |
| A tool is missing: `policy`              | One of your own `allow`, `deny` or `exclude-tools` rules forbids it                                                                                                                    |
| A tool is missing: `files`               | Set `--files-root` to a directory that exists. Not possible when `--http-host` lets other machines connect                                                                             |
| "This token may not download files"      | Tick **Can download files** in the settings of the external service                                                                                                                    |
| A permission error                       | The Moodle user lacks the capability, is not enrolled, or the activity is hidden                                                                                                       |
| "may or may not have been made"          | The connection broke during a change. Look in Moodle before trying again; the server never repeats writes                                                                              |
| "Private calendar events are missing"    | Moodle cannot read this user's calendar because of a deleted course; see the limits below                                                                                              |
| Copying a large course times out         | Raise `--timeout-ms`, and look whether the copy exists before trying again                                                                                                             |

## Limits

- One process serves one site as one Moodle user. There is no login of its own.
- It is developed on Moodle 5.3 and [less tested on others](install.md#moodle-versions). The function
  catalogue comes from 5.3.2. On another version some functions may differ, which `doctor` points out;
  functions it does not know are listed but not callable until you give a `catalog` of your site,
  printed by `docker/export-functions.php`.
- Functions of third-party plugins need such a catalogue too. Until someone reviews them they count
  as destructive.
- Text you send, such as feedback and posts, is plain text. Markdown and HTML in it are not rendered.
  To replace formatted text with it, a tool asks for `drop_formatting: true`, so that no layout is
  lost unnoticed.
- Looking at a submission makes Moodle create an empty record for a student who has not started, as
  opening the grading page does. It changes no state, grade or completion.
- Reading a discussion marks its posts as read, where Moodle tracks that.
- Dates in activity settings must fall in the years that Moodle's own forms offer, 1900 to 2050.
- PDF and Office files are not converted: they can be saved with `--files-root`, not read.
- There are tools to read and build quizzes, but none to take one. At `access: destructive` the gateway
  still reaches Moodle's own functions for that, and a person is asked before an attempt starts. To rule
  it out, set `--deny mod_quiz_start_attempt`.
- Deleting a course in Moodle leaves the assignment extensions of its students in their calendars, and
  Moodle then fails to read those calendars. `moodle_list_deadlines` works around it and says so.
  Extensions that disappear with a single deleted assignment are cleaned up properly.
- Pages and posts over 200 KB of HTML, or nested very deeply, come as plain text without formatting.
- It has not been tried on large production sites.
