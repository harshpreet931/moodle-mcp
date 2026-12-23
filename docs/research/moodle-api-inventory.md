# Moodle external function inventory (Moodle 5.3.2, build 20261207)

The machine-readable companion, `moodle-api-inventory.json`, holds descriptions from Moodle's source, which are under the GPL. It stays on the machine that generated it: git ignores it, and it must not be published with this project. All source paths below are relative to `public/` in the Moodle source tree.

## 1. Method and confidence

- All 67 `db/services.php` files were parsed to an AST with `php-parser` 3.7.0 and evaluated by a small static interpreter. No PHP was executed and no live site was queried. One file is a test fixture (`lib/tests/fixtures/fakeplugins/fake/fullfeatured`), leaving **66 components and 760 functions**. An independent count of `'classname' =>` entries gives 761 including the fixture.
- For every function the class was resolved (including inheritance and traits), and `*_parameters()`, `*_returns()` and `*_is_deprecated()` were evaluated, including exporter-generated structures. Input schemas resolved completely for 756 of 760; output schemas for 731 of 760. The rest carry `inputSchemaComplete` / `outputSchemaComplete: false`.
- Declared facts (name, type, ajax, services, capabilities, login flag) are exact. `domain`, `exposure`, `destructive`, `sendsMessages`, `personalData`, `externalEgress`, `returnsCredentials` are judgements: name/schema rules plus curated lists, with a sample checked against implementations. Treat them as a reviewed starting point, not proof. In particular `personalData: none` means "no person field found in the return schema"; it says nothing about free text.
- UNVERIFIED: nothing here has been tested over HTTP. Claims about runtime behaviour are read from code. They should be turned into integration tests on the Docker site.

Incomplete inputs: `core_grading_save_definitions`, and `mod_assign_save_submission`, `mod_assign_save_grade`, `mod_assign_save_grades`, whose schemas are built at runtime from enabled assignment and grading plugins (`mod/assign/externallib.php:1875`, `:1952`, `:2088`). For the three assign functions the JSON hand-fills `plugindata` for the core plugins.

Incomplete outputs: `tool_dataprivacy_tree_extra_branches`, `gradereport_grader_get_users_in_report`, `core_course_search_courses`, `core_course_get_courses_by_field`, `core_enrol_get_potential_users`, `core_enrol_search_users`, `core_grades_get_enrolled_users_for_selector`, `core_grades_get_gradable_users`, `core_grading_get_definitions`, `core_grading_get_gradingform_instances`, `core_user_get_course_user_profiles`, `core_user_get_users`, `core_user_get_users_by_field`, `mod_assign_list_participants`, `mod_assign_get_participant`, `mod_forum_get_forum_access_information`, `mod_glossary_get_entries_by_letter`, `mod_glossary_get_entries_by_date`, `mod_glossary_get_entries_by_category`, `mod_glossary_get_entries_by_author`, `mod_glossary_get_entries_by_author_id`, `mod_glossary_get_entries_by_search`, `mod_glossary_get_entries_by_term`, `mod_glossary_get_entries_to_approve`, `mod_glossary_get_entry_by_id`, `mod_h5pactivity_get_h5pactivity_access_information`, `mod_quiz_get_users_in_report`, `mod_scorm_get_scorm_access_information`, `mod_workshop_get_workshop_access_information`.

**Consequence for codegen:** schemas vary per site (plugins, config defaults, custom fields). Ship a static catalogue as the baseline, and offer an authoritative dump by calling `external_api::external_function_info()` inside Moodle (CLI script or companion plugin). `core_webservice_get_site_info` lists the functions the token may call but **returns no schemas**, and no core external function does.

## 2. Headline numbers

| Fact | Count |
|---|---|
| Functions (excluding fixture) | 760 |
| Declared read / write | 378 / 382 |
| Read / write after correcting mislabelled ones | 364 / 396 |
| `ajax => true` | 430 |
| In the built-in `moodle_mobile_app` service | 430 |
| In neither | 46 |
| `loginrequired => false` | 30 |
| Declaring capabilities in `services.php` | 405 |
| Write functions declaring no capability | 181 |
| Deprecated | 8 |
| Useful in principle (core + situational + multiplexer) | 603 |
| `core` functions that are not in the mobile service | 147 |

The last row matters: a token for the built-in mobile service cannot create users, courses, cohorts or groups, or enrol other users (self-enrolment works). Full coverage needs a **custom external service** listing the functions. Being `ajax` does not stop a function from being added to one. Core has no external function that creates a service or adds functions to it, so setup is via the admin UI, a CLI/DB script, or a plugin that declares `$services` in its `db/services.php`.

The `capabilities` field is documentation, not enforcement (checks live in each implementation) and is often missing. Never present it as authoritative.

### By component

moodle 402, mod_quiz 34, mod_assign 28, tool_dataprivacy 25, mod_forum 22, mod_workshop 19, mod_glossary 18, tool_lp 17, mod_lesson 17, mod_lti 16, mod_feedback 15, mod_data 13, mod_bigbluebuttonbn 10, mod_wiki 10, mod_scorm 9, tool_mobile 8, mod_h5pactivity 7, mod_choice 6, tool_policy 4, tool_usertours 4, gradereport_user 4, message_airnotifier 4, tiny_autosave 3, qbank_columnsortorder 3, tool_templatelibrary 2, aiplacement_courseassist 2, aiplacement_editor 2, auth_email 2, block_accessreview 2, enrol_guest 2, enrol_manual 2, enrol_meta 2, enrol_self 2, gradingform_guide 2, gradingform_rubric 2, gradereport_overview 2, message_popup 2, mod_book 2, mod_folder 2, mod_imscp 2, mod_page 2, mod_resource 2, mod_url 2, paygw_paypal 2, tool_admin_presets 1, tool_analytics 1, tool_behat 1, tool_xmldb 1, block_recentlyaccesseditems 1, block_starredcourses 1, customfield_number 1, gradereport_grader 1, gradereport_singleview 1, editor_tiny 1, tiny_equation 1, tiny_media 1, tiny_premium 1, media_videojs 1, mod_label 1, quizaccess_seb 1, qbank_editquestion 1, qbank_managecategories 1, qbank_tagquestion 1, qbank_viewquestiontext 1, report_competency 1, report_insights 1

### Inside the `moodle` component, by subsystem (derived from the name)

core_competency 83, core_message 45, core_course 35, core_reportbuilder 26, core_user 21, core_group 19, core_calendar 17, core_grades 12, core 10, core_cohort 8, core_courseformat 8, core_enrol 8, core_customfield 8, core_blog 7, core_tag 7, core_notes 6, core_xapi 6, core_ai 6, core_auth 5, core_backup 5, core_badges 5, core_completion 5, core_search 5, core_files 4, core_output 4, core_question 4, core_contentbank 4, core_comment 3, core_grading 3, core_block 3, core_admin 3, core_session 2, core_form 2, core_rating 2, core_role 2, core_filters 2, core_my 1, core_webservice 1, core_h5p 1, core_table 1, core_payment 1, core_dynamic 1, core_sms 1

## 3. Proposed domains (toolsets)

Every function is in exactly one of 20 domains: 19 usable, plus `internal`, which should never be registered as tools.

| Domain | Scope | Total | Read | Write | In mobile service | exposure=core |
|---|---|---|---|---|---|---|
| `site` | Site info, public/app config, plugin state, AI/SMS providers, custom-field admin, global search | 33 | 11 | 22 | 16 | 6 |
| `users` | Accounts, profiles, preferences, sign-up and password flows | 18 | 4 | 14 | 10 | 10 |
| `privacy` | GDPR data requests, purposes, policies and consent | 20 | 6 | 14 | 7 | 0 |
| `courses` | Courses, categories, copy/import, my courses | 25 | 15 | 10 | 13 | 24 |
| `content` | Course sections and modules, static resources (page, book, url, file, folder, label, imscp) | 32 | 17 | 15 | 22 | 16 |
| `enrolment` | Enrol, unenrol, participants, role assignment | 17 | 8 | 9 | 8 | 17 |
| `groups` | Groups, groupings, cohorts | 27 | 12 | 15 | 6 | 26 |
| `assignments` | mod_assign: submissions, grading, overrides | 28 | 9 | 19 | 24 | 25 |
| `quizzes` | mod_quiz attempts, structure, overrides, plus the few question-bank functions | 37 | 15 | 22 | 20 | 30 |
| `grades` | Gradebook items, tree, categories, rubrics/guides, grade reports | 23 | 10 | 13 | 12 | 13 |
| `forums` | mod_forum discussions, posts, subscriptions | 22 | 7 | 15 | 21 | 20 |
| `messaging` | Conversations, contacts, notifications | 43 | 23 | 20 | 42 | 43 |
| `calendar` | Events, action events, subscriptions | 15 | 10 | 5 | 14 | 15 |
| `activities` | choice, feedback, h5pactivity, lesson, lti, scorm, workshop, bigbluebuttonbn, xAPI | 105 | 64 | 41 | 91 | 69 |
| `collaboration` | glossary, wiki, database, blog, comments, notes, ratings, tags | 65 | 36 | 29 | 60 | 43 |
| `competencies` | Frameworks, competencies, plans, templates, evidence | 95 | 37 | 58 | 17 | 52 |
| `progress` | Completion and badges | 10 | 5 | 5 | 7 | 10 |
| `reports` | Report builder, insights, accessibility review | 29 | 8 | 21 | 6 | 8 |
| `files` | Draft files, private files, content bank | 12 | 2 | 10 | 7 | 8 |
| `internal` | UI plumbing, secrets and unusable functions; never exposed as tools | 104 | 65 | 39 | 27 | 0 |
| **Total** | | **760** | 364 | 396 | 430 | 435 |


Each function also has one `exposure`:

| exposure | Count | Meaning |
|---|---|---|
| `core` | 435 | Everyday value to a student, teacher or admin |
| `situational` | 162 | Works, but niche; off by default |
| `view_event` | 49 | Only logs "X was viewed". Can also mark activity completion, so it is a write. Never call implicitly |
| `ui_internal` | 87 | Templates, strings, drag-and-drop, device registration, tours, editor plumbing |
| `unusable_with_token` | 9 | Moodle-form submitters that fail the sesskey check over token REST (section 6) |
| `deprecated` | 8 | See section 5 |
| `multiplexer` | 6 | One function, many operations (section 5) |
| `secret` | 4 | Its purpose is to hand out a credential |

603 functions are still far too many to register as individual tools. Recommendation: a small set of curated task-level tools per domain, plus a generic search/describe/call trio over this catalogue for the long tail, both governed by the same policy flags.

## 4. Risk flags

### Destructive

Deletes or removes: `tool_admin_presets_delete_preset`, `tool_dataprivacy_delete_purpose`, `tool_dataprivacy_delete_category`, `enrol_manual_unenrol_users`, `enrol_meta_delete_instances`, `core_blog_delete_entry`, `core_calendar_delete_calendar_events`, `core_calendar_delete_subscription`, `core_cohort_delete_cohort_members`, `core_cohort_delete_cohorts`, `core_comment_delete_comments`, `core_course_delete_categories`, `core_course_delete_courses`, `core_course_delete_modules`, `core_enrol_unenrol_user_enrolment`, `core_group_delete_group_members`, `core_group_delete_groupings`, `core_group_delete_groups`, `core_group_unassign_grouping`, `core_message_delete_contacts`, `core_message_delete_conversations_by_id`, `core_message_delete_message`, `core_message_delete_message_for_all_users`, `core_notes_delete_notes`, `core_role_unassign_roles`, `core_user_delete_users`, `core_competency_delete_competency_framework`, `core_competency_delete_competency`, `core_competency_remove_competency_from_course`, `core_competency_remove_competency_from_template`, `core_competency_delete_template`, `core_competency_delete_plan`, `core_competency_remove_competency_from_plan`, `core_competency_remove_related_competency`, `core_competency_delete_user_evidence`, `core_competency_delete_user_evidence_competency`, `core_competency_delete_evidence`, `core_customfield_delete_field`, `core_customfield_delete_category`, `core_xapi_delete_state`, `core_xapi_delete_states`, `core_contentbank_delete_content`, `core_ai_delete_provider_instance`, `mod_assign_remove_submission`, `mod_assign_delete_overrides`, `mod_choice_delete_choice_responses`, `mod_data_delete_entry`, `mod_data_delete_saved_preset`, `mod_forum_delete_post`, `mod_glossary_delete_entry`, `mod_lti_delete_tool_proxy`, `mod_lti_delete_tool_type`, `mod_lti_delete_course_tool_type`, `mod_quiz_delete_overrides`, `mod_quiz_delete_grade_items`, `mod_workshop_delete_submission`.

Irreversible state change: `tool_dataprivacy_approve_data_request`, `tool_dataprivacy_bulk_approve_data_requests`, `tool_dataprivacy_confirm_contexts_for_deletion`, `core_message_decline_contact_request`, `core_reportbuilder_filters_reset`, `core_reportbuilder_conditions_reset`, `mod_assign_submit_for_grading`, `mod_assign_reveal_identities`, `mod_bigbluebuttonbn_end_meeting`, `mod_lesson_finish_attempt`, `mod_quiz_process_attempt`.

Conditional (depends on arguments): `tool_mobile_call_external_functions`, `core_courseformat_update_course`, `core_course_edit_module`, `core_course_edit_section`, `core_course_import_course`, `core_form_dynamic_form`, `core_grades_update_grades`, `core_user_update_picture`, `core_user_update_private_files`, `core_customfield_toggle_shared`, `core_admin_set_plugin_state`, `mod_bigbluebuttonbn_update_recording`.

Notes:
- `core_course_delete_courses` first stores the course in the category recycle bin if that is enabled, and permanently empties the course's own recycle bin (`admin/tool/recyclebin/lib.php:171`). Modules go through the course bin when it is enabled. Undo therefore depends on site configuration.
- `core_course_import_course` with `deletecontent=1` wipes the target course (`course/externallib.php:1741`).
- `core_grades_update_grades` accepts a `deleted` flag in its item details.
- `core_competency_delete_template` takes `deleteplans`.

### Sends messages or email

Direct purpose: `tool_dataprivacy_contact_dpo`, `tool_dataprivacy_create_data_request`, `auth_email_signup_user`, `core_auth_request_password_reset`, `core_auth_resend_confirmation_email`, `core_message_create_contact_request`, `core_message_send_instant_messages`, `core_message_send_messages_to_conversation`, `core_reportbuilder_schedules_send`.

Side effect (some depend on settings, plugin options or a `notify` argument, some are sent later by cron): `tool_dataprivacy_approve_data_request`, `tool_dataprivacy_bulk_approve_data_requests`, `tool_dataprivacy_deny_data_request`, `tool_dataprivacy_bulk_deny_data_requests`, `enrol_manual_enrol_users`, `enrol_self_enrol_user`, `gradingform_guide_grader_gradingpanel_store`, `gradingform_rubric_grader_gradingpanel_store`, `core_badges_enable_badges`, `core_comment_add_comments`, `core_completion_mark_course_self_completed`, `core_grades_grader_gradingpanel_point_store`, `core_grades_grader_gradingpanel_scale_store`, `core_user_create_users`, `mod_assign_save_submission`, `mod_assign_submit_for_grading`, `mod_assign_save_grade`, `mod_assign_save_grades`, `mod_assign_submit_grading_form`, `mod_feedback_process_page`, `mod_forum_add_discussion_post`, `mod_forum_add_discussion`, `mod_quiz_process_attempt`.

Enrolment welcome messages come from a hook, not the function body (`enrol/manual/db/hooks.php:30`, `enrol/self/db/hooks.php:30`), so scanning the implementation alone misses them. Third-party plugins can add more. Default to "may notify" for any write affecting another user.

### Personal data in the return schema

- Identity fields (email, username, phone, address, first/last name): `tool_dataprivacy_get_users`, `tool_lp_search_users`, `gradereport_grader_get_users_in_report`, `core_badges_get_user_badges`, `core_badges_get_user_badge_by_hash`, `core_course_get_enrolled_users_by_cmid`, `core_enrol_get_enrolled_users`, `core_enrol_get_enrolled_users_with_capability`, `core_enrol_get_potential_users`, `core_enrol_search_users`, `core_grades_get_enrolled_users_for_selector`, `core_grades_get_gradable_users`, `core_message_get_contact_requests`, `core_user_create_users`, `core_user_get_course_user_profiles`, `core_user_get_users`, `core_user_get_users_by_field`, `core_webservice_get_site_info`, `mod_assign_list_participants`, `mod_assign_get_participant`, `mod_quiz_get_users_in_report`, `report_competency_data_for_report`.
- Display name or picture: `tool_lp_data_for_competency_summary`, `tool_lp_data_for_user_competency_summary`, `tool_lp_data_for_user_competency_summary_in_plan`, `tool_lp_data_for_user_competency_summary_in_course`, `gradereport_user_get_grade_items`, `core_comment_get_comments`, `core_comment_add_comments`, `core_message_get_blocked_users`, `core_message_data_for_messagearea_search_messages`, `core_message_message_search_users`, `core_message_get_user_contacts`, `core_message_get_conversations`, `core_message_get_conversation`, `core_message_get_conversation_between_users`, `core_message_get_self_conversation`, `core_message_get_conversation_members`, `core_message_get_member_info`, `core_message_search_contacts`, `core_message_get_conversation_messages`, `core_rating_get_item_ratings`, `core_search_get_relevant_users`, `core_user_update_picture`, `mod_choice_get_choice_results`, `mod_data_get_entries`, `mod_data_get_entry`, `mod_data_search_entries`, `mod_feedback_get_non_respondents`, `mod_feedback_get_responses_analysis`, `mod_forum_get_forum_discussions`, `mod_forum_get_discussion_posts_by_userid`, `mod_glossary_get_entries_by_letter`, `mod_glossary_get_entries_by_date`, `mod_glossary_get_entries_by_category`, `mod_glossary_get_authors`, `mod_glossary_get_entries_by_author`, `mod_glossary_get_entries_by_author_id`, `mod_glossary_get_entries_by_search`, `mod_glossary_get_entries_by_term`, `mod_glossary_get_entries_to_approve`, `mod_glossary_get_entry_by_id`.
- Opaque content that may hold anything: `tool_mobile_call_external_functions`, `gradereport_user_get_grades_table`, `core_courseformat_get_overview_information`, `core_get_fragment`, `core_search_get_results`, `core_search_get_top_results`, `core_block_get_course_blocks`, `core_block_get_dashboard_blocks`, `core_table_get_dynamic_table_content`, `core_xapi_get_state`, `core_dynamic_tabs_get_content`, `core_reportbuilder_retrieve_report`, `core_reportbuilder_retrieve_system_report`, `mod_feedback_get_analysis`, `mod_lti_get_tool_launch_data`, `mod_scorm_get_scorm_user_data`, `mod_workshop_get_assessment_form_definition`.
- A further 103 return only user IDs.

These are mostly other people's data. Which fields come back depends on the token owner's capabilities.

### Returns credentials or secrets

`tool_mobile_get_autologin_key`, `tool_mobile_get_tokens_for_qr_login`, `core_calendar_get_calendar_export_token`, `core_webservice_get_site_info`, `tiny_premium_get_api_key`, `mod_bigbluebuttonbn_meeting_info`, `mod_bigbluebuttonbn_get_join_url`, `mod_lesson_get_lessons_by_courses`, `mod_lesson_get_lesson`, `mod_lti_get_tool_launch_data`, `mod_lti_get_ltis_by_courses`, `mod_lti_get_tool_proxies`, `mod_lti_create_tool_proxy`, `mod_lti_delete_tool_proxy`, `mod_lti_get_tool_proxy_registration_request`, `mod_lti_get_tool_types`, `mod_lti_get_tool_types_and_proxies`, `mod_lti_create_tool_type`, `mod_lti_update_tool_type`, `mod_quiz_get_quizzes_by_courses`, `mod_quiz_get_overrides`.

`core_webservice_get_site_info` is the surprising one. Every client calls it first, and it can return `userprivateaccesskey`, plus `sitesecret` when the user holds `moodle/site:config` (`webservice/externallib.php:226-228`). **Redact both before they reach a model or a log.** LTI tool functions return shared secrets; lesson, LTI and quiz listings contain `password` fields.

### Sends data to external systems

`aiplacement_courseassist_summarise_text`, `aiplacement_courseassist_explain_text`, `aiplacement_editor_generate_image`, `aiplacement_editor_generate_text`, `tiny_media_preview`, `mod_bigbluebuttonbn_can_join`, `mod_bigbluebuttonbn_get_recordings`, `mod_bigbluebuttonbn_get_recordings_to_import`, `mod_bigbluebuttonbn_update_recording`, `mod_bigbluebuttonbn_end_meeting`, `mod_bigbluebuttonbn_meeting_info`, `mod_bigbluebuttonbn_get_join_url`, `mod_lti_create_tool_proxy`, `mod_lti_create_tool_type`, `mod_lti_is_cartridge`, `paygw_paypal_get_config_for_js`, `paygw_paypal_create_transaction_complete`.

### Callable without login

`tool_mobile_get_plugins_supporting_mobile`, `tool_mobile_get_public_config`, `tool_mobile_validate_subscription_key`, `tool_mobile_get_tokens_for_qr_login`, `tool_policy_get_policy_version`, `tool_templatelibrary_list_templates`, `tool_templatelibrary_load_canonical_template`, `auth_email_get_signup_settings`, `auth_email_signup_user`, `core_auth_confirm_user`, `core_auth_request_password_reset`, `core_auth_is_minor`, `core_auth_is_age_digital_consent_verification_enabled`, `core_auth_resend_confirmation_email`, `core_blog_get_entries`, `core_blog_view_entries`, `core_fetch_notifications`, `core_form_get_filetypes_browser_data`, `core_get_component_strings`, `core_get_string`, `core_get_strings`, `core_output_load_template`, `core_output_load_template_with_dependencies`, `core_output_load_fontawesome_icon_system_map`, `core_user_set_user_preferences`, `tiny_autosave_resume_session`, `tiny_autosave_reset_session`, `tiny_autosave_update_session`, `media_videojs_get_language`, `paygw_paypal_create_transaction_complete`.

`tool_mobile_get_public_config` can be called with no token through `lib/ajax/service-nologin.php`, which suits a connectivity and version check before authentication (UNVERIFIED over HTTP).

## 5. Traps in the metadata

**`type` is not trustworthy for MCP read-only hints.** Declared `read` but changes state: `tool_mobile_get_tokens_for_qr_login`, `tool_usertours_fetch_and_start_tour`, `core_backup_submit_copy_form`, `core_blog_view_entries`, `core_course_set_favourite_courses`, `core_session_touch`, `core_competency_competency_framework_viewed`, `core_competency_competency_viewed`, `core_competency_create_user_evidence_competency`, `core_competency_user_competency_viewed`, `core_competency_user_competency_viewed_in_plan`, `core_competency_user_competency_viewed_in_course`, `core_competency_user_competency_plan_viewed`, `core_competency_template_viewed`, `mod_lti_view_lti`. The most serious are `core_backup_submit_copy_form` (starts a course copy), `core_competency_create_user_evidence_competency` and `core_course_set_favourite_courses` (`course/externallib.php:4277`). In reverse, `tool_dataprivacy_tree_extra_branches` is declared `write` but only reads. Use `effectiveType` from the JSON.

**Multiplexers hide operations from an allowlist.** Policy must look at arguments, not just the function name:

| Function | Dispatches on | Risk |
|---|---|---|
| `core_courseformat_update_course` | `action`: any callable method on the format's stateactions class (`course/format/classes/external/update_course.php:113`), e.g. `cm_delete`, `section_delete`, `cm_move`, `cm_duplicate`, `section_add` | Deletes content through a function that looks like an update |
| `tool_mobile_call_external_functions` | nested `requests[].function` | Bypasses a function allowlist in our client. Moodle does still check the token's service. Runs in order and stops at the first error. Only for tokens tied to a service |
| `core_update_inplace_editable` | `component` + `itemtype` | Renames activities, sections, cohorts, tags, report columns; also changes group membership and role assignments (`user_groups`, `user_roles`) |
| `core_get_fragment`, `core_table_get_dynamic_table_content`, `core_dynamic_tabs_get_content` | callback, handler or tab class | Return arbitrary HTML |

Wrap the first and third in typed tools with an enum of allowed actions, and block raw access to the rest.

**Deprecated (8):** runtime-flagged: `core_course_get_module`, `core_course_edit_module`, `core_course_edit_section`, `core_course_get_course_content_items`, `core_courseformat_create_module`, `mod_quiz_get_user_attempts` (use `mod_quiz_get_user_quiz_attempts`). Description only: `tool_lp_search_cohorts` (use `core_cohort_search_cohorts`), `core_grades_get_groups_for_selector` (use `core_group_get_groups_for_selector`). Several are marked for removal in Moodle 6.0. The two sources disagree, so check both `*_is_deprecated()` and the description.

**Possible Moodle bug:** for user-restricted services the lookup requires `su.validuntil < :now` (`webservice/lib.php:1426`, `:1530`), which appears inverted: an authorised user with a *future* expiry would be refused. Leave the per-user expiry empty and use token expiry instead. UNVERIFIED at runtime.

## 6. Gaps: important operations with no external function

Verified by absence from all 66 files, plus reading the nearest candidates.

### Why the obvious workarounds fail

- **`core_courseformat_new_module` cannot create normal activities.** It refuses any module lacking `FEATURE_QUICKCREATE` (`course/format/classes/external/new_module.php:95`), and the only core module declaring it is `mod_subsection` (`mod/subsection/lib.php:48`).
- **`core_form_dynamic_form` cannot be used to submit forms with a token.** Many missing features exist as dynamic forms (create report, grade item, question category, custom field, content-bank upload). However, `moodleform` requires a valid `sesskey` as soon as the submission marker is present (`lib/formslib.php:293`), it reads that key from the request (`lib/sessionlib.php:73`), and REST rejects undeclared parameters (`lib/external/classes/external_api.php:372`). Only the calendar, assignment-grading, quiz, lesson and feedback functions opt out with `ignoresesskey` (for example `calendar/externallib.php:897`). The other form-based functions fail the same way: `core_backup_submit_copy_form`, `core_enrol_submit_user_enrolment_form`, `qbank_tagquestion_submit_tags_form` and five `tool_dataprivacy_*_form` functions.

### Gap table

| Operation | Today | What it needs (existing PHP API to wrap) |
|---|---|---|
| **Create an activity or resource** | None, except subsections. Workaround: duplicate a template activity (`cm_duplicate`), move it, rename it | `create_module()` / `add_moduleinfo()` (`course/lib.php:2470`, `course/modlib.php:49`) |
| **Update activity settings** (dates, grading, description, completion, access restrictions) | None. Rename, show/hide, move, indent and group mode only; due dates partly via `core_calendar_update_event_start_day` or user/group overrides | `update_module()` / `update_moduleinfo()` (`course/lib.php:2508`, `course/modlib.php:635`) |
| Edit section summary or restrictions | Name only (inplace editable) | course format actions / `course_update_section` |
| **Create, edit, read or import questions; manage question categories** | Only move, set status, search shared banks, move category | `question_type::save_question()` (`question/type/questiontypebase.php:366`), `qformat_default::importprocess()` (`question/format.php:340`) |
| **Add specific questions to a quiz** | Random questions only (`mod_quiz_add_random_questions`) | `quiz_add_quiz_question()` (`mod/quiz/locallib.php:1742`) |
| Author activity content: book chapters, lesson pages, feedback items, database fields, glossary categories, workshop phase changes | None (feedback items can only be reordered) | Per-module APIs |
| **Enrolment methods** (add, configure, enable, delete an instance) | Meta links only (`enrol_meta_add_instances` / `_delete_instances`); list via `core_enrol_get_course_enrolment_methods` | `enrol_plugin::add_instance / update_instance / update_status / delete_instance` (`lib/enrollib.php:2606`, `:2646`, `:2718`, `:2744`) |
| Edit an enrolment's dates or status | `core_enrol_submit_user_enrolment_form` is unusable; for manual enrolments re-calling `enrol_manual_enrol_users` takes `timestart`, `timeend`, `suspend` | `course_enrolment_manager::edit_enrolment()` |
| **List roles, read or change capabilities** | None. `core_role_assign_roles` and `enrol_manual_enrol_users` need a numeric `roleid`; the only way to see one is on a user who already holds it (`core_enrol_get_enrolled_users`) | `get_all_roles()`, `get_assignable_roles()` |
| **Create, download or restore a backup** | None. Only progress/links for existing async jobs, plus course duplicate and import | `backup_controller`, `restore_controller` |
| **Read or write site settings** | None. Read-only slices via `tool_mobile_get_config` | `get_config` / `set_config()` (`lib/moodlelib.php:935`) with a settings allowlist |
| Install, upgrade or list plugins | Enable/disable only (`core_admin_set_plugin_state`) | plugin manager; CLI is more suitable |
| **Scheduled tasks, cache purge, maintenance mode** | None | `\core\task\manager` (`lib/classes/task/manager.php:1910`), `purge_caches()` (`lib/moodlelib.php:1222`) |
| **Logs, participation, live logs, activity completion report, site stats** | None | log readers (`report/log`, `report/participation`, `report/progress`) |
| **Create or edit a custom report** | Listing and retrieving reports works well (`core_reportbuilder_list_reports`, `core_reportbuilder_retrieve_report`, paged). Columns, filters and conditions can be edited, but the report itself, audiences and schedules cannot be created | `\core_reportbuilder\local\helpers\report` |
| Create grade items, set weights, grade letters or scales; export grades | Categories only (`core_grades_create_gradecategories`) | `grade_item::insert()` (`lib/grade/grade_item.php:527`), grade export plugins |
| Create or award badges | Enable/disable and read | `badge::issue()` (`badges/classes/badge.php:430`) |
| Course completion criteria | None (only marking completion) | completion criteria classes |
| Course reset | None | `reset_course_userdata()` (`lib/moodlelib.php:4910`) |
| Auto-create groups | None; easily composed client-side | none needed |
| Bulk user upload; define profile fields | Users can be created in batches; field definitions cannot | profile form classes |
| Update a calendar event | Works, but only via the form-encoded `core_calendar_submit_create_update_form` | Typed wrapper in our server |
| Upload to content bank | None | content bank API |
| Manage web service tokens and services | None | `webservice` class |

Things that look missing but exist: suspend a user (`core_user_update_users.suspended`), add a section (`section_add` action), announcements (`mod_forum_add_discussion` on the news forum), assignment and quiz overrides, reopening quiz attempts, rubric definition writing (`core_grading_save_definitions`).

### Recommendation

Core alone gives strong student, grading, communication, enrolment and reporting coverage, but **weak authoring and site administration**. Provide an optional companion plugin (for example `local_mcp`) that ships: (1) a pre-declared service listing the needed functions, (2) wrappers for the bold rows above, (3) a schema-dump function. The server should detect it via `core_webservice_get_site_info` and degrade cleanly without it. Do not scrape HTML forms or reuse browser sessions to fill gaps.

## 7. New in this version: REST API v2 and an OAuth2 server

Moodle now ships a routed API at `/api/rest/v2` (`lib/classes/router/route_loader_interface.php:32`), with a generated OpenAPI document at `openapi.json` (`lib/classes/router/route_loader.php:64`), bearer personal access tokens prefixed `pat_` (`lib/classes/api/token_manager.php:35`), and an OAuth2 authorization server with scopes (`lib/classes/route/oauth2.php`; authorization code, refresh and client credentials grants in `lib/classes/oauth2/hook_callbacks.php:92-102`).

It is **not yet a replacement**. Core has only 14 API route methods: user preferences (4), OAuth2 client admin (6), question bank counts/banks/categories (3), templates (1). Scopes already exist for courses, content, enrolments, grades, users and config, which signals direction rather than availability. The classic REST endpoint reads only `wstoken` (`webservice/rest/locallib.php`), so `pat_` and OAuth2 tokens do not work there. OAuth2 needs the optional `league/oauth2-server` Composer package. Without `$CFG->routerconfigured`, URLs go through `/r.php` (`lib/classes/router.php:120`).

Architectural implication: put transport and auth behind an interface so v2 can be added function by function. `question/banks` and `question/categories` already fill read gaps in the classic API.

## 8. Mapping external descriptions to JSON Schema

### Building blocks

| PHP class | Shape | Defaults worth knowing |
|---|---|---|
| `external_value(type, desc, required, default, allownull)` | scalar | `VALUE_REQUIRED`, **`NULL_ALLOWED`** |
| `external_single_structure(keys, desc, required, default, allownull)` | object | `VALUE_REQUIRED`, `NULL_NOT_ALLOWED` |
| `external_multiple_structure(content, desc, required, default, allownull)` | array | `VALUE_REQUIRED`, `NULL_NOT_ALLOWED` |
| `external_function_parameters(keys)` | top-level object | Warns on top-level `VALUE_OPTIONAL` scalars, debug mode only |
| `external_format_value` | integer enum: 1 HTML, 0 MOODLE, 2 PLAIN, 4 MARKDOWN | default 1 when `VALUE_DEFAULT` |
| `external_warnings` | array of `{item?, itemid?, warningcode, message}` | `VALUE_OPTIONAL` |
| `external_files` | array of file objects, all fields optional | |

### Structure rules

| Moodle | JSON Schema (input) | JSON Schema (output) |
|---|---|---|
| single structure | `type: object`, `properties`, `additionalProperties: false` (Moodle rejects unknown keys, `external_api.php:372`) | `type: object`; allow additional properties for forward compatibility |
| multiple structure | `type: array`, `items` | same |
| `VALUE_REQUIRED` | in `required` | in `required` |
| `VALUE_DEFAULT` | not required, `default: <value>`. If the default comes from site config or `time()`, omit `default` and explain it in the description | not required |
| `VALUE_OPTIONAL` | not required, no `default` | not required |
| `NULL_ALLOWED` | do not advertise `null`; treat `null` as "omit" | `type: [T, "null"]` |
| returns `null` description (48 functions) | n/a | no `outputSchema`; the response body is literally `null` |
| top-level array (76) or scalar (100) return | n/a | wrap, e.g. `{ "items": [...] }` or `{ "value": ... }`, because MCP structured output has required an object. Check against the current spec |

### PARAM types

| PARAM | Input | Notes |
|---|---|---|
| `INT`, `INTEGER` | `integer` | Also used for unix timestamps in seconds and for 0/1 flags |
| `FLOAT`, `NUMBER` | `number` | |
| `LOCALISEDFLOAT` | `string` | Uses the user's decimal separator |
| `BOOL` | `boolean` | Send `1`/`0`, see pitfalls |
| `ALPHA` / `ALPHAEXT` | `^[a-zA-Z]*$` / `^[a-zA-Z_-]*$` | |
| `ALPHANUM` / `ALPHANUMEXT`, `SAFEDIR` | `^[a-zA-Z0-9]*$` / `^[a-zA-Z0-9_-]*$` | |
| `SAFEPATH` / `SEQUENCE` | `^[a-zA-Z0-9/_-]*$` / `^[0-9,]*$` | |
| `COMPONENT`, `PLUGIN`, `AREA` | `string` | Lowercase frankenstyle; invalid values clean to `''` |
| `TEXT`, `NOTAGS` | `string`, "plain text, no HTML tags" | |
| `CLEANHTML`, `CLEAN` | `string`, "HTML" | |
| `RAW`, `RAW_TRIMMED` | `string` | May be HTML, JSON or anything; read the description |
| `URL`, `LOCALURL` | `string` | Avoid `format: uri`: empty and relative values occur |
| `EMAIL`, `USERNAME`, `HOST`, `FILE`, `PATH`, `TAG`, `BASE64`, `PEM`, `STRINGID` | `string` | |
| `LANG`, `THEME`, `AUTH`, `CAPABILITY`, `TIMEZONE` | `string` | Validated against what is installed on that site |

Use patterns on **inputs only**; on outputs they cause false failures. In the parameters, `INT` accounts for 1,394 of about 2,350 scalars, then `RAW` 255 and `BOOL` 155.

### Pitfalls

1. **Validation rejects, it does not clean.** `validate_param()` cleans the value and throws if the result differs (`lib/classes/param.php:603-638`). So `PARAM_TEXT` with `a < b` or `<b>`, `RAW_TRIMMED` with a trailing space, or HTML that the purifier would reformat in `CLEANHTML` all fail with `invalidparameter`. Trim and check on our side and return a helpful message.
2. **Booleans.** Form-encoded `"true"`/`"false"` are rejected; only `1`, `0` and real booleans pass (`external_api.php:330-335`, `param.php:628`). Serialise as `1`/`0`.
3. **REST input is form-encoded, not JSON** (`$_GET` merged with `$_POST`, `webservice/rest/locallib.php:83`). Nested data must use PHP bracket syntax: `courses[0][fullname]=...`.
4. **An empty array cannot be expressed.** The key vanishes, so a *required* empty list fails with "Missing required key", and an optional one becomes its default. "Clear this list" may be impossible.
5. **`null` cannot be expressed** either; an empty string is not null and fails for `INT`. Omit the key.
6. **Almost every scalar claims `NULL_ALLOWED`** because it is the constructor default. It carries no intent. Passing it through doubles every type in the input schema for no benefit.
7. **Arguments are passed positionally after validation** (`array_values`, then `call_user_func_array`, `webservice/lib.php`). A missing top-level `VALUE_OPTIONAL` shifts later arguments. Affected: `core_table_get_dynamic_table_content` (`sortdata`, `filters`), `core_get_fragment` and `tool_mobile_get_content` (`args`, last position, harmless).
8. **Errors return a JSON body with `exception`, `errorcode`, `message`** (`locallib.php:177`); the code sets no error status, so detect them by body, not HTTP status. The exception is a disabled REST protocol, which returns 403 with no JSON body (`webservice/rest/server.php:37`). Even a denied capability looks like this.
9. **Partial success.** Many batch functions return `warnings` rather than failing. Surface warnings in every result; some batches use a transaction and others do not.
10. **An object with only absent optional fields serialises as `[]`**, not `{}`, because PHP cannot tell them apart. Normalise using the schema.
11. **JSON inside strings.** 16 functions return a `RAW` scalar holding JSON or HTML (for example `core_courseformat_get_state`, `core_courseformat_update_course`, `core_grades_get_grade_tree`). Some inputs are the same: `formdata`, `jsonformdata`, `filtercondition`. Decode or wrap them.
12. **Name/value lists.** 44 parameters are arrays of `{name,value}` or `{key,value}` pairs (`options`, `criteria`, `filters`, quiz `data`). Allowed names are only in the prose description. These deserve hand-written enums or flattened arguments; a raw schema is not enough for a model.
13. **Descriptions are weak**: typos, developer jargon, `"id"`. Plan an override layer for names and descriptions, kept separate from generated data.
14. **Schemas depend on the site**: assignment plugins, course defaults, languages, profile fields.
15. **Output control.** Set `moodlewssettingraw`, `moodlewssettingfilter`, `moodlewssettingfileurl`, `moodlewssettinglang` and `moodlewssettingtimezone` per request (`webservice/lib.php:1206`). Default output is unfiltered text with rewritten file URLs.
16. **Large requests.** Moodle works around `max_input_vars` only for non-multipart bodies (`lib/setuplib.php:886-897`). Use `application/x-www-form-urlencoded` for calls; keep multipart for `webservice/upload.php`.
17. **Unknown output keys are dropped silently**, and a mismatch between a plugin's data and its declared returns raises `invalidresponse` *after* the write has happened. Do not blindly retry writes on that error.
18. **No idempotency keys and few pagination conventions.** Paging parameters vary: `page`/`perpage`, `limitfrom`/`limitnum`, `offset`/`limit`. Normalise them in curated tools.

## 9. JSON file format

Top level: `moodleRelease`, `moodleVersion`, `generatedAt`, `functionCount`, `counts`, `functions[]`. Each function has: `name`, `component`, `subsystem`, `domain`, `exposure`, `description`, `declaredType`, `effectiveType`, `ajax`, `loginRequired`, `mobileService`, `services`, `capabilities`, `deprecated {replacement, runtimeFlag}`, `destructive` (`deletes` / `irreversible` / `conditional` / null), `sendsMessages` (`direct` / `side_effect` / null), `personalData` (`identity` / `name` / `userid` / `opaque` / `none`), `returnsCredentials`, `externalEgress`, `definedAt`, `implementedAt`, `class`, `method`, `inputSchema`, `inputSchemaComplete`, `outputSchema`, `outputSchemaComplete`. Lossless Moodle detail is kept in `x-moodle-*` annotations. The file is about 3.3 MB, so slim it at build time rather than loading it whole.

## 10. Open questions

1. Is a companion plugin acceptable, or must the server work on unmodified Moodle only? This decides whether authoring is possible at all.
2. Which older Moodle versions must be supported? This inventory covers 5.3.2 only; function availability must be checked against `core_webservice_get_site_info` at connection time.
3. Do the runtime claims marked UNVERIFIED hold on the Docker site, especially the sesskey failures, the `validuntil` comparison and the no-token public config call?

## Appendix: all functions by domain

Key: `R`/`W` effective type; `s` situational, `u` UI-internal, `v` view event, `x` unusable with a token, `d` deprecated, `m` multiplexer, `k` secret; `!` destructive flag, `@` sends messages.

### site (33)

`tool_admin_presets_delete_preset` (Ws!), `tool_mobile_get_public_config` (R), `tool_mobile_get_config` (R), `aiplacement_courseassist_summarise_text` (Ws), `aiplacement_courseassist_explain_text` (Ws), `aiplacement_editor_generate_image` (Ws), `aiplacement_editor_generate_text` (Ws), `core_check_get_result_admintree` (Rs), `core_search_get_results` (R), `core_search_get_search_areas_list` (R), `core_search_view_results` (Wv), `core_search_get_top_results` (R), `core_webservice_get_site_info` (R), `core_block_get_dashboard_blocks` (Rs), `core_filters_get_available_in_context` (Rs), `core_filters_get_all_states` (Rs), `core_customfield_delete_field` (Ws!), `core_customfield_create_category` (Ws), `core_customfield_delete_category` (Ws!), `core_customfield_convert_category` (Ws), `core_customfield_move_field` (Ws), `core_customfield_move_category` (Ws), `core_customfield_toggle_shared` (Ws!), `core_admin_set_plugin_state` (Ws!), `core_admin_set_plugin_order` (Ws), `core_admin_set_block_protection` (Ws), `core_ai_delete_provider_instance` (Ws!), `core_ai_set_policy_status` (Ws), `core_ai_get_policy_status` (Rs), `core_ai_set_action` (Ws), `core_ai_set_provider_status` (Ws), `core_ai_set_provider_order` (Ws), `core_sms_set_gateway_status` (Ws)

### users (18)

`auth_email_signup_user` (Ws@), `core_auth_confirm_user` (Ws), `core_auth_request_password_reset` (Ws@), `core_auth_resend_confirmation_email` (Ws@), `core_my_view_page` (Wv), `core_user_create_users` (W@), `core_user_delete_users` (W!), `core_user_get_course_user_profiles` (R), `core_user_get_users` (R), `core_user_get_users_by_field` (R), `core_user_update_users` (W), `core_user_update_user_preferences` (W), `core_user_view_user_list` (Wv), `core_user_view_user_profile` (Wv), `core_user_get_user_preferences` (R), `core_user_update_picture` (W!), `core_user_set_user_preferences` (W), `core_user_agree_site_policy` (Ws)

### privacy (20)

`tool_dataprivacy_cancel_data_request` (Ws), `tool_dataprivacy_contact_dpo` (Ws@), `tool_dataprivacy_mark_complete` (Ws), `tool_dataprivacy_get_data_request` (Rs), `tool_dataprivacy_approve_data_request` (Ws!@), `tool_dataprivacy_bulk_approve_data_requests` (Ws!@), `tool_dataprivacy_deny_data_request` (Ws@), `tool_dataprivacy_bulk_deny_data_requests` (Ws@), `tool_dataprivacy_get_users` (Rs), `tool_dataprivacy_delete_purpose` (Ws!), `tool_dataprivacy_delete_category` (Ws!), `tool_dataprivacy_confirm_contexts_for_deletion` (Ws!), `tool_dataprivacy_set_context_defaults` (Ws), `tool_dataprivacy_get_access_information` (Rs), `tool_dataprivacy_create_data_request` (Ws@), `tool_dataprivacy_get_data_requests` (Rs), `tool_policy_get_policy_version` (Rs), `tool_policy_submit_accept_on_behalf` (Ws), `tool_policy_get_user_acceptances` (Rs), `tool_policy_set_acceptances_status` (Ws)

### courses (25)

`block_recentlyaccesseditems_get_recent_items` (R), `block_starredcourses_get_starred_courses` (R), `core_backup_get_async_backup_progress` (R), `core_backup_get_async_backup_links_backup` (R), `core_backup_get_async_backup_links_restore` (R), `core_backup_get_copy_progress` (R), `core_course_create_categories` (W), `core_course_create_courses` (W), `core_course_delete_categories` (W!), `core_course_delete_courses` (W!), `core_course_duplicate_course` (W), `core_course_get_categories` (R), `core_course_get_courses` (R), `core_course_import_course` (W!), `core_course_search_courses` (R), `core_course_update_categories` (W), `core_course_update_courses` (W), `core_course_view_course` (Wv), `core_course_get_user_navigation_options` (R), `core_course_get_user_administration_options` (R), `core_course_get_courses_by_field` (R), `core_course_get_enrolled_courses_by_timeline_classification` (R), `core_course_get_enrolled_courses_with_action_events_by_timeline_classification` (R), `core_course_get_recent_courses` (R), `core_course_set_favourite_courses` (W)

### content (32)

`core_course_delete_modules` (W!), `core_course_get_contents` (R), `core_course_get_course_module` (R), `core_course_get_course_module_by_instance` (R), `core_course_get_module` (Rd), `core_courseformat_get_state` (R), `core_courseformat_get_overview_information` (R), `core_courseformat_log_view_overview_information` (Wv), `core_courseformat_new_module` (W), `core_courseformat_update_course` (Wm!), `core_courseformat_create_module` (Wd), `core_course_edit_module` (Wd!), `core_course_edit_section` (Wd!), `core_course_check_updates` (R), `core_course_get_updates_since` (R), `core_course_get_course_content_items` (Rd), `core_course_view_module_instance_list` (Wv), `core_update_inplace_editable` (Wm), `core_block_get_course_blocks` (Rs), `mod_book_view_book` (Wv), `mod_book_get_books_by_courses` (R), `mod_folder_view_folder` (Wv), `mod_folder_get_folders_by_courses` (R), `mod_imscp_view_imscp` (Wv), `mod_imscp_get_imscps_by_courses` (R), `mod_label_get_labels_by_courses` (R), `mod_page_view_page` (Wv), `mod_page_get_pages_by_courses` (R), `mod_resource_view_resource` (Wv), `mod_resource_get_resources_by_courses` (R), `mod_url_view_url` (Wv), `mod_url_get_urls_by_courses` (R)

### enrolment (17)

`enrol_guest_get_instance_info` (R), `enrol_guest_validate_password` (W), `enrol_manual_enrol_users` (W@), `enrol_manual_unenrol_users` (W!), `enrol_meta_add_instances` (W), `enrol_meta_delete_instances` (W!), `enrol_self_get_instance_info` (R), `enrol_self_enrol_user` (W@), `core_enrol_get_course_enrolment_methods` (R), `core_enrol_get_enrolled_users` (R), `core_enrol_get_enrolled_users_with_capability` (R), `core_enrol_get_potential_users` (R), `core_enrol_search_users` (R), `core_enrol_get_users_courses` (R), `core_enrol_unenrol_user_enrolment` (W!), `core_role_assign_roles` (W), `core_role_unassign_roles` (W!)

### groups (27)

`core_cohort_add_cohort_members` (W), `core_cohort_create_cohorts` (W), `core_cohort_delete_cohort_members` (W!), `core_cohort_delete_cohorts` (W!), `core_cohort_get_cohort_members` (R), `core_cohort_search_cohorts` (R), `core_cohort_get_cohorts` (R), `core_cohort_update_cohorts` (W), `core_grades_get_groups_for_selector` (Rd), `core_group_add_group_members` (W), `core_group_assign_grouping` (W), `core_group_create_groupings` (W), `core_group_create_groups` (W), `core_group_delete_group_members` (W!), `core_group_delete_groupings` (W!), `core_group_delete_groups` (W!), `core_group_get_activity_allowed_groups` (R), `core_group_get_activity_groupmode` (R), `core_group_get_course_groupings` (R), `core_group_get_course_groups` (R), `core_group_get_course_user_groups` (R), `core_group_get_group_members` (R), `core_group_get_groupings` (R), `core_group_get_groups` (R), `core_group_unassign_grouping` (W!), `core_group_update_groupings` (W), `core_group_update_groups` (W)

### assignments (28)

`mod_assign_copy_previous_attempt` (W), `mod_assign_get_grades` (R), `mod_assign_get_assignments` (R), `mod_assign_get_submissions` (R), `mod_assign_get_user_flags` (R), `mod_assign_set_user_flags` (W), `mod_assign_get_user_mappings` (R), `mod_assign_revert_submissions_to_draft` (W), `mod_assign_lock_submissions` (W), `mod_assign_unlock_submissions` (W), `mod_assign_save_submission` (W@), `mod_assign_submit_for_grading` (W!@), `mod_assign_save_grade` (W@), `mod_assign_save_grades` (W@), `mod_assign_save_user_extensions` (W), `mod_assign_reveal_identities` (W!), `mod_assign_view_grading_table` (Wv), `mod_assign_view_submission_status` (Wv), `mod_assign_get_submission_status` (R), `mod_assign_list_participants` (R), `mod_assign_submit_grading_form` (W@), `mod_assign_get_participant` (R), `mod_assign_view_assign` (Wv), `mod_assign_start_submission` (W), `mod_assign_remove_submission` (W!), `mod_assign_save_overrides` (W), `mod_assign_delete_overrides` (W!), `mod_assign_get_overrides` (R)

### quizzes (37)

`core_question_update_flag` (W), `core_question_move_questions` (W), `core_question_search_shared_banks` (R), `mod_quiz_get_quizzes_by_courses` (R), `mod_quiz_view_quiz` (Wv), `mod_quiz_get_user_attempts` (Rd), `mod_quiz_get_user_quiz_attempts` (R), `mod_quiz_get_user_best_grade` (R), `mod_quiz_get_combined_review_options` (Rs), `mod_quiz_start_attempt` (W), `mod_quiz_get_attempt_data` (R), `mod_quiz_get_attempt_summary` (R), `mod_quiz_save_attempt` (W), `mod_quiz_process_attempt` (W!@), `mod_quiz_get_attempt_review` (R), `mod_quiz_view_attempt` (Wv), `mod_quiz_view_attempt_summary` (Wv), `mod_quiz_view_attempt_review` (Wv), `mod_quiz_get_quiz_feedback_for_grade` (R), `mod_quiz_get_quiz_access_information` (R), `mod_quiz_get_attempt_access_information` (R), `mod_quiz_get_quiz_required_qtypes` (Rs), `mod_quiz_set_question_version` (W), `mod_quiz_reopen_attempt` (W), `mod_quiz_add_random_questions` (W), `mod_quiz_update_filter_condition` (W), `mod_quiz_save_overrides` (W), `mod_quiz_delete_overrides` (W!), `mod_quiz_get_overrides` (R), `mod_quiz_create_grade_items` (W), `mod_quiz_delete_grade_items` (W!), `mod_quiz_update_grade_items` (W), `mod_quiz_update_slots` (W), `mod_quiz_create_grade_item_per_section` (W), `mod_quiz_get_users_in_report` (R), `qbank_editquestion_set_status` (W), `qbank_managecategories_move_category` (W)

### grades (23)

`gradingform_guide_grader_gradingpanel_fetch` (Ws), `gradingform_guide_grader_gradingpanel_store` (Ws@), `gradingform_rubric_grader_gradingpanel_fetch` (Ws), `gradingform_rubric_grader_gradingpanel_store` (Ws@), `gradereport_overview_get_course_grades` (R), `gradereport_overview_view_grade_report` (Wv), `gradereport_user_get_grades_table` (R), `gradereport_user_view_grade_report` (Wv), `gradereport_user_get_grade_items` (R), `gradereport_user_get_access_information` (R), `core_grades_update_grades` (W!), `core_grades_grader_gradingpanel_point_fetch` (Ws), `core_grades_grader_gradingpanel_point_store` (Ws@), `core_grades_grader_gradingpanel_scale_fetch` (Ws), `core_grades_grader_gradingpanel_scale_store` (Ws@), `core_grades_create_gradecategories` (W), `core_grades_get_feedback` (R), `core_grades_get_gradeitems` (R), `core_grades_get_grade_tree` (R), `core_grades_get_gradable_users` (R), `core_grading_get_definitions` (R), `core_grading_get_gradingform_instances` (R), `core_grading_save_definitions` (W)

### forums (22)

`mod_forum_get_forums_by_courses` (R), `mod_forum_get_discussion_posts` (R), `mod_forum_get_forum_discussions` (R), `mod_forum_view_forum` (Wv), `mod_forum_view_forum_discussion` (Wv), `mod_forum_add_discussion_post` (W@), `mod_forum_add_discussion` (W@), `mod_forum_can_add_discussion` (R), `mod_forum_get_forum_access_information` (R), `mod_forum_set_subscription_state` (W), `mod_forum_set_lock_state` (W), `mod_forum_toggle_favourite_state` (W), `mod_forum_set_pin_state` (W), `mod_forum_delete_post` (W!), `mod_forum_get_discussion_posts_by_userid` (R), `mod_forum_get_discussion_post` (R), `mod_forum_prepare_draft_area_for_post` (W), `mod_forum_update_discussion_post` (W), `mod_forum_set_forum_subscription` (W), `mod_forum_set_forum_tracking` (W), `mod_forum_mark_posts_read` (W), `mod_forum_set_read_state` (W)

### messaging (43)

`core_message_mute_conversations` (W), `core_message_unmute_conversations` (W), `core_message_block_user` (W), `core_message_get_contact_requests` (R), `core_message_create_contact_request` (W@), `core_message_confirm_contact_request` (W), `core_message_decline_contact_request` (W!), `core_message_get_received_contact_requests_count` (R), `core_message_delete_contacts` (W!), `core_message_delete_conversations_by_id` (W!), `core_message_delete_message` (W!), `core_message_get_blocked_users` (R), `core_message_data_for_messagearea_search_messages` (R), `core_message_message_search_users` (R), `core_message_get_user_contacts` (R), `core_message_get_conversations` (R), `core_message_get_conversation` (R), `core_message_get_conversation_between_users` (R), `core_message_get_self_conversation` (R), `core_message_get_messages` (R), `core_message_get_conversation_counts` (R), `core_message_get_unread_conversation_counts` (R), `core_message_get_conversation_members` (R), `core_message_get_member_info` (R), `core_message_get_unread_conversations_count` (R), `core_message_mark_all_notifications_as_read` (W), `core_message_mark_all_conversation_messages_as_read` (W), `core_message_mark_message_read` (W), `core_message_mark_notification_read` (W), `core_message_search_contacts` (R), `core_message_send_instant_messages` (W@), `core_message_send_messages_to_conversation` (W@), `core_message_get_conversation_messages` (R), `core_message_unblock_user` (W), `core_message_get_user_notification_preferences` (R), `core_message_get_user_message_preferences` (R), `core_message_set_favourite_conversations` (W), `core_message_unset_favourite_conversations` (W), `core_message_delete_message_for_all_users` (W!), `core_message_get_unread_notification_count` (R), `core_message_set_default_notification` (W), `message_popup_get_popup_notifications` (R), `message_popup_get_unread_popup_notification_count` (R)

### calendar (15)

`core_calendar_get_calendar_monthly_view` (R), `core_calendar_get_calendar_day_view` (R), `core_calendar_get_calendar_upcoming_view` (R), `core_calendar_update_event_start_day` (W), `core_calendar_create_calendar_events` (W), `core_calendar_delete_calendar_events` (W!), `core_calendar_get_calendar_events` (R), `core_calendar_get_action_events_by_timesort` (R), `core_calendar_get_action_events_by_course` (R), `core_calendar_get_action_events_by_courses` (R), `core_calendar_get_calendar_event_by_id` (R), `core_calendar_submit_create_update_form` (W), `core_calendar_get_calendar_access_information` (R), `core_calendar_get_allowed_event_types` (R), `core_calendar_delete_subscription` (W!)

### activities (105)

`core_xapi_statement_post` (Ws), `core_xapi_post_state` (Ws), `core_xapi_get_state` (Rs), `core_xapi_get_states` (Rs), `core_xapi_delete_state` (Ws!), `core_xapi_delete_states` (Ws!), `mod_bigbluebuttonbn_can_join` (R), `mod_bigbluebuttonbn_get_recordings` (R), `mod_bigbluebuttonbn_get_recordings_to_import` (Rs), `mod_bigbluebuttonbn_update_recording` (W!), `mod_bigbluebuttonbn_end_meeting` (W!), `mod_bigbluebuttonbn_completion_validate` (Ws), `mod_bigbluebuttonbn_meeting_info` (R), `mod_bigbluebuttonbn_get_bigbluebuttonbns_by_courses` (R), `mod_bigbluebuttonbn_view_bigbluebuttonbn` (Wv), `mod_bigbluebuttonbn_get_join_url` (W), `mod_choice_get_choice_results` (R), `mod_choice_get_choice_options` (R), `mod_choice_submit_choice_response` (W), `mod_choice_view_choice` (Wv), `mod_choice_get_choices_by_courses` (R), `mod_choice_delete_choice_responses` (W!), `mod_feedback_get_feedbacks_by_courses` (R), `mod_feedback_get_feedback_access_information` (R), `mod_feedback_view_feedback` (Wv), `mod_feedback_get_current_completed_tmp` (R), `mod_feedback_get_items` (R), `mod_feedback_launch_feedback` (W), `mod_feedback_get_page_items` (R), `mod_feedback_process_page` (W@), `mod_feedback_get_analysis` (R), `mod_feedback_get_unfinished_responses` (R), `mod_feedback_get_finished_responses` (R), `mod_feedback_get_non_respondents` (R), `mod_feedback_get_responses_analysis` (R), `mod_feedback_get_last_completed` (R), `mod_feedback_questions_reorder` (W), `mod_h5pactivity_get_h5pactivity_access_information` (R), `mod_h5pactivity_view_h5pactivity` (Wv), `mod_h5pactivity_get_attempts` (R), `mod_h5pactivity_get_results` (R), `mod_h5pactivity_get_h5pactivities_by_courses` (R), `mod_h5pactivity_log_report_viewed` (Wv), `mod_h5pactivity_get_user_attempts` (R), `mod_lesson_get_lessons_by_courses` (R), `mod_lesson_get_lesson_access_information` (R), `mod_lesson_view_lesson` (Wv), `mod_lesson_get_questions_attempts` (R), `mod_lesson_get_user_grade` (R), `mod_lesson_get_user_attempt_grade` (R), `mod_lesson_get_content_pages_viewed` (R), `mod_lesson_get_user_timers` (R), `mod_lesson_get_pages` (R), `mod_lesson_launch_attempt` (W), `mod_lesson_get_page_data` (R), `mod_lesson_process_page` (W), `mod_lesson_finish_attempt` (W!), `mod_lesson_get_attempts_overview` (R), `mod_lesson_get_user_attempt` (R), `mod_lesson_get_pages_possible_jumps` (R), `mod_lesson_get_lesson` (R), `mod_lti_get_tool_launch_data` (Rs), `mod_lti_get_ltis_by_courses` (R), `mod_lti_view_lti` (Wv), `mod_lti_get_tool_proxies` (Rs), `mod_lti_create_tool_proxy` (Ws), `mod_lti_delete_tool_proxy` (Ws!), `mod_lti_get_tool_proxy_registration_request` (Rs), `mod_lti_get_tool_types` (R), `mod_lti_get_tool_types_and_proxies` (Rs), `mod_lti_get_tool_types_and_proxies_count` (Rs), `mod_lti_create_tool_type` (Ws), `mod_lti_update_tool_type` (Ws), `mod_lti_delete_tool_type` (Ws!), `mod_lti_delete_course_tool_type` (Ws!), `mod_lti_toggle_showinactivitychooser` (Ws), `mod_lti_is_cartridge` (Rs), `mod_scorm_view_scorm` (Wv), `mod_scorm_get_scorm_attempt_count` (R), `mod_scorm_get_scorm_scoes` (Rs), `mod_scorm_get_scorm_user_data` (Rs), `mod_scorm_insert_scorm_tracks` (Ws), `mod_scorm_get_scorm_sco_tracks` (Rs), `mod_scorm_get_scorms_by_courses` (R), `mod_scorm_launch_sco` (Ws), `mod_scorm_get_scorm_access_information` (R), `mod_workshop_get_workshops_by_courses` (R), `mod_workshop_get_workshop_access_information` (R), `mod_workshop_get_user_plan` (R), `mod_workshop_view_workshop` (Wv), `mod_workshop_add_submission` (W), `mod_workshop_update_submission` (W), `mod_workshop_delete_submission` (W!), `mod_workshop_get_submissions` (R), `mod_workshop_get_submission` (R), `mod_workshop_get_submission_assessments` (R), `mod_workshop_get_assessment` (R), `mod_workshop_get_assessment_form_definition` (R), `mod_workshop_get_reviewer_assessments` (R), `mod_workshop_update_assessment` (W), `mod_workshop_get_grades` (R), `mod_workshop_evaluate_assessment` (W), `mod_workshop_get_grades_report` (R), `mod_workshop_view_submission` (Wv), `mod_workshop_evaluate_submission` (W)

### collaboration (65)

`core_blog_get_entries` (Rs), `core_blog_view_entries` (Wv), `core_blog_get_access_information` (Rs), `core_blog_add_entry` (Ws), `core_blog_delete_entry` (Ws!), `core_blog_prepare_entry_for_edition` (Ws), `core_blog_update_entry` (Ws), `core_comment_get_comments` (R), `core_comment_add_comments` (W@), `core_comment_delete_comments` (W!), `core_notes_create_notes` (W), `core_notes_delete_notes` (W!), `core_notes_get_course_notes` (R), `core_notes_get_notes` (R), `core_notes_update_notes` (W), `core_notes_view_notes` (Wv), `core_rating_get_item_ratings` (Rs), `core_rating_add_rating` (Ws), `core_tag_get_tagindex` (Rs), `core_tag_get_tags` (Rs), `core_tag_update_tags` (Ws), `core_tag_get_tagindex_per_area` (Rs), `core_tag_get_tag_areas` (Rs), `core_tag_get_tag_collections` (Rs), `core_tag_get_tag_cloud` (Rs), `mod_data_get_databases_by_courses` (R), `mod_data_view_database` (Wv), `mod_data_get_data_access_information` (R), `mod_data_get_entries` (R), `mod_data_get_entry` (R), `mod_data_get_fields` (R), `mod_data_search_entries` (R), `mod_data_approve_entry` (W), `mod_data_delete_entry` (W!), `mod_data_add_entry` (W), `mod_data_update_entry` (W), `mod_data_delete_saved_preset` (W!), `mod_glossary_get_glossaries_by_courses` (R), `mod_glossary_view_glossary` (Wv), `mod_glossary_view_entry` (Wv), `mod_glossary_get_entries_by_letter` (R), `mod_glossary_get_entries_by_date` (R), `mod_glossary_get_categories` (R), `mod_glossary_get_entries_by_category` (R), `mod_glossary_get_authors` (R), `mod_glossary_get_entries_by_author` (R), `mod_glossary_get_entries_by_author_id` (R), `mod_glossary_get_entries_by_search` (R), `mod_glossary_get_entries_by_term` (R), `mod_glossary_get_entries_to_approve` (R), `mod_glossary_get_entry_by_id` (R), `mod_glossary_add_entry` (W), `mod_glossary_delete_entry` (W!), `mod_glossary_update_entry` (W), `mod_glossary_prepare_entry_for_edition` (R), `mod_wiki_get_wikis_by_courses` (R), `mod_wiki_view_wiki` (Wv), `mod_wiki_view_page` (Wv), `mod_wiki_get_subwikis` (R), `mod_wiki_get_subwiki_pages` (R), `mod_wiki_get_subwiki_files` (R), `mod_wiki_get_page_contents` (R), `mod_wiki_get_page_for_editing` (W), `mod_wiki_new_page` (W), `mod_wiki_edit_page` (W)

### competencies (95)

`tool_lp_data_for_competency_summary` (Rs), `tool_lp_list_courses_using_competency` (Rs), `tool_lp_data_for_course_competencies_page` (Rs), `tool_lp_data_for_plans_page` (Rs), `tool_lp_data_for_plan_page` (Rs), `tool_lp_search_cohorts` (Rd), `tool_lp_data_for_user_evidence_list_page` (Rs), `tool_lp_data_for_user_evidence_page` (Rs), `tool_lp_data_for_user_competency_summary` (Rs), `tool_lp_data_for_user_competency_summary_in_plan` (Rs), `tool_lp_data_for_user_competency_summary_in_course` (Rs), `core_competency_create_competency_framework` (W), `core_competency_read_competency_framework` (R), `core_competency_duplicate_competency_framework` (W), `core_competency_delete_competency_framework` (W!), `core_competency_update_competency_framework` (W), `core_competency_list_competency_frameworks` (R), `core_competency_count_competency_frameworks` (Rs), `core_competency_competency_framework_viewed` (Wv), `core_competency_create_competency` (W), `core_competency_read_competency` (R), `core_competency_competency_viewed` (Wv), `core_competency_delete_competency` (W!), `core_competency_update_competency` (W), `core_competency_list_competencies` (R), `core_competency_list_competencies_in_template` (R), `core_competency_count_competencies` (Rs), `core_competency_count_competencies_in_template` (Rs), `core_competency_search_competencies` (R), `core_competency_set_parent_competency` (W), `core_competency_move_up_competency` (Ws), `core_competency_move_down_competency` (Ws), `core_competency_list_course_module_competencies` (R), `core_competency_count_course_module_competencies` (Rs), `core_competency_list_course_competencies` (R), `core_competency_count_competencies_in_course` (Rs), `core_competency_count_courses_using_competency` (Rs), `core_competency_add_competency_to_course` (W), `core_competency_add_competency_to_template` (W), `core_competency_remove_competency_from_course` (W!), `core_competency_set_course_competency_ruleoutcome` (W), `core_competency_remove_competency_from_template` (W!), `core_competency_reorder_course_competency` (Ws), `core_competency_reorder_template_competency` (Ws), `core_competency_create_template` (W), `core_competency_duplicate_template` (W), `core_competency_read_template` (R), `core_competency_delete_template` (W!), `core_competency_update_template` (W), `core_competency_list_templates` (R), `core_competency_list_templates_using_competency` (Rs), `core_competency_count_templates` (Rs), `core_competency_count_templates_using_competency` (Rs), `core_competency_create_plan` (W), `core_competency_update_plan` (W), `core_competency_complete_plan` (W), `core_competency_reopen_plan` (W), `core_competency_read_plan` (R), `core_competency_delete_plan` (W!), `core_competency_list_user_plans` (R), `core_competency_list_plan_competencies` (R), `core_competency_add_competency_to_plan` (W), `core_competency_remove_competency_from_plan` (W!), `core_competency_reorder_plan_competency` (Ws), `core_competency_plan_request_review` (Ws), `core_competency_plan_start_review` (Ws), `core_competency_plan_stop_review` (Ws), `core_competency_plan_cancel_review_request` (Ws), `core_competency_approve_plan` (W), `core_competency_unapprove_plan` (W), `core_competency_template_has_related_data` (Rs), `core_competency_get_scale_values` (R), `core_competency_add_related_competency` (Ws), `core_competency_remove_related_competency` (Ws!), `core_competency_read_user_evidence` (R), `core_competency_delete_user_evidence` (W!), `core_competency_create_user_evidence_competency` (W), `core_competency_delete_user_evidence_competency` (W!), `core_competency_user_competency_cancel_review_request` (Ws), `core_competency_user_competency_request_review` (Ws), `core_competency_user_competency_start_review` (Ws), `core_competency_user_competency_stop_review` (Ws), `core_competency_user_competency_viewed` (Wv), `core_competency_user_competency_viewed_in_plan` (Wv), `core_competency_user_competency_viewed_in_course` (Wv), `core_competency_user_competency_plan_viewed` (Wv), `core_competency_grade_competency` (W), `core_competency_grade_competency_in_plan` (W), `core_competency_grade_competency_in_course` (W), `core_competency_unlink_plan_from_template` (W), `core_competency_template_viewed` (Wv), `core_competency_request_review_of_user_evidence_linked_competencies` (W), `core_competency_update_course_competency_settings` (W), `core_competency_delete_evidence` (W!), `report_competency_data_for_report` (R)

### progress (10)

`core_badges_disable_badges` (W), `core_badges_enable_badges` (W@), `core_badges_get_badge` (R), `core_badges_get_user_badges` (R), `core_badges_get_user_badge_by_hash` (R), `core_completion_get_activities_completion_status` (R), `core_completion_get_course_completion_status` (R), `core_completion_mark_course_self_completed` (W@), `core_completion_update_activity_completion_status_manually` (W), `core_completion_override_activity_completion_status` (W)

### reports (29)

`block_accessreview_get_module_data` (Rs), `block_accessreview_get_section_data` (Rs), `core_reportbuilder_filters_reset` (Ws!), `core_reportbuilder_set_filters` (W), `core_reportbuilder_reports_delete` (W), `core_reportbuilder_reports_get` (R), `core_reportbuilder_list_reports` (R), `core_reportbuilder_retrieve_report` (R), `core_reportbuilder_retrieve_system_report` (Rs), `core_reportbuilder_can_view_system_report` (Rs), `core_reportbuilder_view_report` (Wv), `core_reportbuilder_columns_add` (Ws), `core_reportbuilder_columns_delete` (Ws), `core_reportbuilder_columns_reorder` (Ws), `core_reportbuilder_columns_sort_get` (Rs), `core_reportbuilder_columns_sort_reorder` (Ws), `core_reportbuilder_columns_sort_toggle` (Ws), `core_reportbuilder_conditions_add` (Ws), `core_reportbuilder_conditions_delete` (Ws), `core_reportbuilder_conditions_reorder` (Ws), `core_reportbuilder_conditions_reset` (Ws!), `core_reportbuilder_filters_add` (Ws), `core_reportbuilder_filters_delete` (Ws), `core_reportbuilder_filters_reorder` (Ws), `core_reportbuilder_audiences_delete` (Ws), `core_reportbuilder_schedules_delete` (W), `core_reportbuilder_schedules_send` (W@), `core_reportbuilder_schedules_toggle` (W), `report_insights_action_executed` (Ws)

### files (12)

`core_files_get_files` (R), `core_files_upload` (W), `core_files_delete_draft_files` (W), `core_files_get_unused_draft_itemid` (W), `core_user_add_user_private_files` (Ws), `core_user_get_private_files_info` (Rs), `core_user_prepare_private_files_for_edition` (Ws), `core_user_update_private_files` (Ws!), `core_contentbank_delete_content` (W!), `core_contentbank_rename_content` (W), `core_contentbank_copy_content` (W), `core_contentbank_set_content_visibility` (W)

### internal (104)

`tool_analytics_potential_contexts` (Ru), `tool_behat_get_entity_generator` (Ru), `tool_dataprivacy_submit_selected_courses_form` (Wx), `tool_dataprivacy_create_purpose_form` (Wx), `tool_dataprivacy_create_category_form` (Wx), `tool_dataprivacy_set_contextlevel_form` (Wx), `tool_dataprivacy_set_context_form` (Wx), `tool_dataprivacy_tree_extra_branches` (Ru), `tool_dataprivacy_get_category_options` (Ru), `tool_dataprivacy_get_purpose_options` (Ru), `tool_dataprivacy_get_activity_options` (Ru), `tool_lp_data_for_competency_frameworks_manage_page` (Ru), `tool_lp_data_for_competencies_manage_page` (Ru), `tool_lp_data_for_template_competencies_page` (Ru), `tool_lp_data_for_templates_manage_page` (Ru), `tool_lp_data_for_related_competencies_section` (Ru), `tool_lp_search_users` (Ru), `tool_mobile_get_plugins_supporting_mobile` (Ru), `tool_mobile_get_autologin_key` (Wk), `tool_mobile_get_content` (Ru), `tool_mobile_call_external_functions` (Wm!), `tool_mobile_validate_subscription_key` (Wu), `tool_mobile_get_tokens_for_qr_login` (Wk), `tool_templatelibrary_list_templates` (Ru), `tool_templatelibrary_load_canonical_template` (Ru), `tool_usertours_fetch_and_start_tour` (Wu), `tool_usertours_step_shown` (Wu), `tool_usertours_complete_tour` (Wu), `tool_usertours_reset_tour` (Wu), `tool_xmldb_invoke_move_action` (Wu), `auth_email_get_signup_settings` (Ru), `customfield_number_recalculate_value` (Wu), `gradereport_grader_get_users_in_report` (Ru), `gradereport_singleview_get_grade_items_for_search_widget` (Ru), `core_auth_is_minor` (Ru), `core_auth_is_age_digital_consent_verification_enabled` (Ru), `core_backup_submit_copy_form` (Wx), `core_calendar_get_timestamps` (Ru), `core_calendar_get_calendar_export_token` (Rk), `core_courseformat_file_handlers` (Ru), `core_courseformat_get_section_content_items` (Ru), `core_course_get_enrolled_users_by_cmid` (Ru), `core_course_add_content_item_to_user_favourites` (Wu), `core_course_remove_content_item_from_user_favourites` (Wu), `core_course_get_activity_chooser_footer` (Ru), `core_course_toggle_activity_recommendation` (Wu), `core_enrol_submit_user_enrolment_form` (Wx), `core_fetch_notifications` (Ru), `core_session_touch` (Wu), `core_session_time_remaining` (Ru), `core_form_get_filetypes_browser_data` (Ru), `core_form_dynamic_form` (Wx!), `core_get_component_strings` (Ru), `core_get_fragment` (Rm), `core_get_string` (Ru), `core_get_strings` (Ru), `core_get_user_dates` (Ru), `core_grades_get_enrolled_users_for_selector` (Ru), `core_group_get_groups_for_selector` (Ru), `core_message_message_processor_config_form` (Wu), `core_message_get_message_processor` (Ru), `core_output_load_template` (Ru), `core_output_load_template_with_dependencies` (Ru), `core_output_load_fontawesome_icon_system_map` (Ru), `core_question_get_random_question_summaries` (Ru), `core_search_get_relevant_users` (Ru), `core_user_add_user_device` (Wu), `core_user_update_user_device_public_key` (Wu), `core_user_search_identity` (Ru), `core_user_remove_user_device` (Wu), `core_block_fetch_addable_blocks` (Ru), `core_customfield_reload_template` (Ru), `core_h5p_get_trusted_h5p_file` (Ru), `core_table_get_dynamic_table_content` (Rm), `core_create_userfeedback_action_record` (Wu), `core_payment_get_available_gateways` (Ru), `core_dynamic_tabs_get_content` (Rm), `core_change_editmode` (Wu), `core_output_poll_stored_progress` (Ru), `core_message_set_unsent_message` (Wu), `core_message_get_unsent_message` (Ru), `editor_tiny_get_configuration` (Ru), `tiny_autosave_resume_session` (Wu), `tiny_autosave_reset_session` (Wu), `tiny_autosave_update_session` (Wu), `tiny_equation_filter` (Ru), `tiny_media_preview` (Ru), `tiny_premium_get_api_key` (Rk), `media_videojs_get_language` (Ru), `message_airnotifier_is_system_configured` (Ru), `message_airnotifier_are_notification_preferences_configured` (Ru), `message_airnotifier_get_user_devices` (Ru), `message_airnotifier_enable_device` (Wu), `mod_data_get_mapping_information` (Ru), `quizaccess_seb_validate_quiz_keys` (Ru), `mod_quiz_get_reopen_attempt_confirmation` (Ru), `mod_quiz_get_edit_grading_page_data` (Ru), `paygw_paypal_get_config_for_js` (Ru), `paygw_paypal_create_transaction_complete` (Wu), `qbank_columnsortorder_set_columnbank_order` (Wu), `qbank_columnsortorder_set_hidden_columns` (Wu), `qbank_columnsortorder_set_column_size` (Wu), `qbank_tagquestion_submit_tags_form` (Wx), `qbank_viewquestiontext_set_question_text_format` (Wu)

