# Moodle web service wire protocol

Research date 2026-12-22. Primary source: Moodle 5.3.2 (Build 20261207, `public/version.php`).

Conventions:
- Paths are relative to the Moodle web root (`public/`) unless they start with `../`.
- **[live]** = also observed with token-less/invalid-token HTTP probes against a local 5.3.2 dev site with debugging off. No valid token was used, so everything about successful authenticated calls is **source-read only**.
- **[diff]** = checked by diffing the same file across `MOODLE_401/404/405/500/501/502/503_STABLE` from `raw.githubusercontent.com/moodle/moodle/<branch>/...`.
- `UNVERIFIED` marks anything not confirmed.

---

## 1. Endpoint map

| Purpose | URL | Auth | Error format |
|---|---|---|---|
| Classic REST | `/webservice/rest/server.php` | `wstoken` param | §4 shape A |
| Classic REST, user/password | `/webservice/rest/simpleserver.php` | `wsusername`/`wspassword`, needs `auth_webservice` plugin enabled | A |
| SOAP + WSDL | `/webservice/soap/server.php?wsdl=1&wstoken=` | `wstoken`, SOAP protocol enabled | SOAP fault |
| Get token | `/login/token.php` | POST username/password/service | B |
| Browser/SSO token | `/admin/tool/mobile/launch.php` | browser session | HTML |
| Upload to draft | `/webservice/upload.php` | `token` param | B |
| Download | `/webservice/pluginfile.php/...` | `token` param | B |
| Download own draft | `/webservice/draftfile.php/...` | `token` param | B |
| Download with user key | `/tokenpluginfile.php/{key}/...` | key in path | HTML, 404 |
| AJAX | `/lib/ajax/service.php?sesskey=` | session cookie + sesskey | C |
| AJAX public | `/lib/ajax/service-nologin.php` | none | C |
| Routed REST v2 | `/api/rest/v2/...` or `/r.php/api/rest/v2/...` | cookie; from 5.3 also PAT / OAuth2 bearer | D / E |
| OpenAPI | `<v2 base>/openapi.json` | none | D |
| OAuth2 server (5.3+) | `/oauth2/{authorize,token,access_token,refresh,revoke}` (same `r.php` rule) | client | E |

---

## 2. Classic REST request

`webservice/rest/locallib.php:77-108`.

- Parameters come **only** from `array_merge($_GET, $_POST)` (:83). POST wins on a top-level clash; no deep merge.
- **JSON bodies are not read.** Send `application/x-www-form-urlencoded` (or multipart). A JSON body gives an "invalid token" response in XML, because `moodlewsrestformat` is not seen either **[live]**.
- The token is only read from the `wstoken` param (:100). **No `Authorization` header support** on this endpoint, in any version checked [diff].
- Reserved keys removed before validation: `moodlewsrestformat`, `wstoken`, `wsfunction` (and `wsusername`, `wspassword` on simpleserver), plus `moodlewssetting*` (`webservice/lib.php:1188-1217`).
- Any other unknown top-level key is a hard failure: `Unexpected keys (...) detected in parameter array.` (`lib/external/classes/external_api.php:372-376`). Do not add tracing/cache-buster params.
- Always POST. GET works but leaks the token to logs and proxies.

### 2.1 Encoding rules

PHP form decoding applies, then `external_api::validate_parameters` (`external_api.php:321-395`).

| Value | Encoding |
|---|---|
| scalar | `name=value` |
| list of scalars | `ids[0]=1&ids[1]=2` |
| list of objects | `courses[0][fullname]=X&courses[0][categoryid]=1` |
| object | `options[key]=value` |
| boolean | **`1` / `0` only** |
| int | canonical decimal, no whitespace, no leading zeros, no `+` |
| float | `.` decimal separator |
| optional and unset | **omit the key** |
| null | **cannot be expressed** |
| empty list / empty object | **cannot be expressed** |

Reasons:

- Booleans: `0`,`1`,true,false are accepted directly (`external_api.php:330-335`). Anything else goes to `param::validate_param`, which cleans `'true'` to `1` and then rejects because `$param != $cleaned` (`lib/classes/param.php:628-631`, `:817-830`). So `true`/`false` strings are rejected on PHP 8.
- Ints and strings: rejected if `(string)$param !== (string)$cleaned` (`param.php:632-635`). `""` for an int is therefore invalid (cleans to `0`). `PARAM_TEXT`, `PARAM_NOTAGS`, `PARAM_ALPHANUM*` etc. **reject** rather than sanitise when cleaning would alter the value.
- Null: `null` is allowed by the validator when `allownull` (:322), but form encoding always yields a string.
- Empty list: `ids=` is a string and fails "Only arrays accepted" (:379); `ids[]=` is `['']`. If the parameter is `VALUE_REQUIRED` and you must send an empty list, plain REST cannot do it.
- **Workaround for null and empty arrays**: `tool_mobile_call_external_functions` takes JSON arguments (§8), so both can be represented.
- List keys are discarded and reindexed (:387-391), so gaps do not matter. Objects may be sent in any key order.
- PHP rewrites `.` and spaces to `_` in top-level key names (PHP behaviour, not in Moodle source).
- `max_input_vars`: PHP truncates silently beyond the limit. Moodle's workaround (`lib/setuplib.php:886-`) only runs for logged-in users, and WS auth happens after setup, so **it never helps WS calls**. Chunk bulk writes; truncation otherwise appears as a "Missing required key" error or, worse, missing trailing rows. PHP default 1000; recommended Moodle minimum was not re-verified (UNVERIFIED).

Function arguments are validated twice in practice: once by the server (`webservice/lib.php:1467`) and usually again by the function itself.

### 2.2 Global settings

`webservice/lib.php:1194-1200`, `lib/external/classes/external_settings.php`, `lib/external/classes/util.php:470-597`.

| Param | Default | Effect |
|---|---|---|
| `moodlewsrestformat` | **`xml`** | `json` or `xml`; any other value silently means XML |
| `moodlewssettingraw` | 0 | 1 = return DB text without `format_text`/cleaning. Original format is kept. Needed for read-modify-write. Unsanitised HTML |
| `moodlewssettingfilter` | 0 | 1 = run text filters (multilang, mathjax...). With 0, multilang sites return `<span class="multilang">` for all languages |
| `moodlewssettingfileurl` | 1 | rewrite `@@PLUGINFILE@@` to `webservice/pluginfile.php` URLs. Set 0 for round-trip editing |
| `moodlewssettinglang` | '' | language for the call; must be an installed pack (PARAM_LANG), otherwise ignored |
| `moodlewssettingtimezone` | '' | per-call timezone; ignored if `$CFG->forcetimezone` set (`webservice/lib.php:1330-1333`) |

Without `raw`, returned text is converted and `*format` becomes `1` (HTML) (`util.php:590-592`). Formats: 0 Moodle, 1 HTML, 2 plain, 4 Markdown.

**Data-loss trap**: reading without `raw=1&fileurl=0` and writing back stores absolutised file URLs and cleaned HTML.

---

## 3. Classic REST success response

`webservice/rest/locallib.php:114-146`.

- HTTP 200, body is the JSON-encoded return value.
- Functions with no return description return JSON **`null`** (:118-124). Not an empty body.
- Return values pass through `clean_returnvalue` (`external_api.php:410-492`):
  - undeclared keys are dropped silently;
  - missing `VALUE_OPTIONAL` keys are omitted, so optional is "absent", not null;
  - missing required or wrongly typed data raises `invalidresponse` **after the function has run**. A write may already be committed. Never auto-retry a write on `invalidresponse`.
- `PARAM_BOOL` comes back as `true`/`false`, `PARAM_INT` as numbers. `PARAM_RAW` is returned with its PHP type (`param.php:678-681`, `fix_utf8` passes non-strings), so "raw" fields can be a number or a string. Output schemas must be tolerant.
- `json_encode` is called without error handling (:135); an unencodable value would yield an empty 200 body. Treat empty body as a protocol error.
- `send_response` errors reuse shape A.

### Warnings

`external_warnings` (`lib/external/classes/external_warnings.php:35-49`): `warnings: [{item?, itemid?, warningcode, message}]`, optional.

- Successful HTTP and no exception, yet the operation may have partly or wholly failed. Example: functions using `util::validate_courses` (e.g. in `mod/page/classes/external.php`, `mod/folder/classes/external.php`) drop inaccessible courses and only add `{item:'course', warningcode:'1', message:'No access rights in course context'}` (`util.php:93-116`).
- `warningcode` is per-function free text; numeric codes are not globally meaningful (`mod/assign/externallib.php:102,166,302`).
- Always surface warnings to the model; for writes with warnings, flag a partial result.

---

## 4. Error shapes and HTTP status

**Rule: classic REST returns HTTP 200 for every Moodle exception.** `exception_handler` → `send_error` → `exit(1)` never sets a status (`webservice/lib.php:1354-1366`, `rest/locallib.php:155-167`). **[live]**

### Shape A: classic REST

```json
{"exception":"core\\exception\\moodle_exception","errorcode":"invalidtoken","message":"Invalid token - token not found"}
```
**[live]**. `debuginfo` is added when site debugging is on (`locallib.php:182`). `errorcode` is absent for non-Moodle PHP exceptions (:178).

XML: `<EXCEPTION class="..."><ERRORCODE/><MESSAGE/><DEBUGINFO/></EXCEPTION>` **[live]**.

- **Never match on `exception`.** From 4.5 the core exception classes are namespaced and the old names are aliases (`lib/classes/exception/moodle_exception.php:116`; the file is absent in 4.4 and present in 4.5 [diff]), so `get_class()` gives `core\exception\...` on 4.5+ and `moodle_exception` on ≤4.4. Match on `errorcode`.
- `message` is localised. Never match on it.
- Detecting an error: the body is an object with a string `exception` key. Some valid responses contain keys such as `errorcode` or `error`, so do not use those alone.

### Shape B: AJAX_SCRIPT entry points (token.php, upload.php, webservice/pluginfile.php, draftfile.php)

```json
{"error":"...","errorcode":"invalidtoken","stacktrace":null,"debuginfo":null,"reproductionlink":null}
```
HTTP 200 **[live]**. Source `lib/classes/output/core_renderer_ajax.php:47-73`; early-boot variant without `reproductionlink` `bootstrap_renderer.php:190-207`.

- `upload.php` errors have `Content-Type: text/plain` when a file is attached (`lib/setup.php:946-948`) **[live]**. Parse the body regardless of content type.
- `webservice/pluginfile.php` with a `Range` header: the JSON error comes back as **`206 Partial Content`** **[live]**. A downloader must inspect content type and body, not just status.
- A missing file calls `send_header_404()` first, so 404 + JSON (`lib/filelib.php:2117-2129`).

### Shape C: AJAX service and batch entries

```json
[{"error":true,"exception":{"message":"...","errorcode":"servicenotavailable","link":"...","moreinfourl":"..."}}]
```
**[live]** (`external_api.php:269-280`, `lib/ajax/service.php:79-133`). Success entry: `{"error":false,"data":...}`.

### Shape D: routed REST v2

```json
{"message":"Invalid API key provided or token has been revoked.","stacktrace":[],"errorcode":"invalidapitoken"}
```
with **real statuses**: 400 invalid parameter, 401 bad PAT (plus `WWW-Authenticate: Bearer realm="Moodle API", error="invalid_token"`), 403 access denied/insufficient scope (`error="insufficient_scope"`, `scope="..."`), 404, 500 (`lib/classes/router/response/*.php`). 401 seen **[live]**.

- Not logged in on a `requirelogin` route: **303 redirect to HTML login page**, not 401 **[live]** (`/question/counts`).
- Unknown route: 404 with an **HTML** body **[live]**. `error_handler::determineContentType` checks the prefix `/rest/api/v2/` whereas routes live at `/api/rest/v2`, so its JSON default never matches (`lib/classes/router/error_handler.php:35` vs `route_loader_interface.php:32`).

### Shape E: OAuth2 errors

RFC 6749 style `{"error","error_description","hint"}` with 400/401 **[live]**.

### 4.1 Condition table (classic REST, 5.3.2)

| Condition | HTTP | errorcode | Source |
|---|---|---|---|
| REST protocol or web services disabled | **403, empty body** | none | `rest/server.php:36-41` |
| CLI maintenance mode | **503 HTML**, `Retry-After: 300` | none | `lib/setup.php:356-371` |
| Normal maintenance mode | 200 | `sitemaintenance` | `webservice/lib.php:1100-1101` |
| Upgrade in progress | 200 | `upgraderunning` | `lib/setup.php:787-792`, early handler :668-671 |
| Upgrade pending (new code, not yet run) | no check on the WS path; the site may answer normally or fail unpredictably | n/a | no `moodle_needs_upgrading()` caller in WS or `require_login` |
| Wrong host/scheme vs `$CFG->wwwroot` | **303 to wwwroot** **[live]** | none | `lib/setuplib.php:683-732` |
| Unknown/empty token | 200 | `invalidtoken` | `webservice/lib.php:1146` **[live]** |
| Expired token, first use | 200 | `accessexception` (**token row deleted**) | :1149-1152 |
| Expired token, later uses | 200 | `invalidtoken` | follows from above |
| Token IP restriction | 200 | `accessexception` | :1161-1170 |
| Missing `webservice/rest:use` | 200 | `accessexception` | :1115-1118 |
| Function exists but not in token's service; service disabled; required capability missing; user not authorised | 200 | `accessexception` | :1444-1460 |
| Function not on site at all | 200 | **`invalidrecordunknown`** (debug off) / `invalidrecord` (debug on) | `external_api.php:56`, `lib/dmllib.php:195-215` |
| No `wsfunction` | 200 | `invalidparameter` | `webservice/lib.php:1390` |
| Bad arguments | 200 | `invalidparameter` | `external_api.php:321-395` |
| Capability missing inside a function | 200 | `nopermissions` (usually) | `required_capability_exception` |
| Not enrolled, hidden course/activity, restricted activity | 200 | `requireloginerror` | `lib/moodlelib.php:2495-2671` |
| Context outside token's context | 200 | `restrictedcontextexception` | `external_api.php:511-522` |
| Policy not agreed | 200 | `sitepolicynotagreed` | `lib/moodlelib.php:2468-2473` |
| Forced password change | 200 | `forcepasswordchangenotice`, or `nopasswordchangeforced` | :2384-2401 |
| Required profile fields empty | 200 | `usernotfullysetup` | :2411-2417 |
| Suspended / unconfirmed / deleted / nologin / expired password | 200 | `wsaccessusersuspended` / `wsaccessuserunconfirmed` / `wsaccessuserdeleted` / `wsaccessusernologin` / `wsaccessuserexpired` | `webservice/lib.php:1062-1102` |
| Return value fails own schema | 200 | `invalidresponse` | `external_api.php:410-492` |
| Missing DB record | 200 | `invalidrecordunknown` (debug off), specific codes when on | `lib/dmllib.php:195-` |

Consequences:

1. **`accessexception` is ambiguous.** The real reason lives only in `debuginfo`, which is hidden unless debugging is on. The client must enumerate likely causes and use `core_webservice_get_site_info` to narrow it: if site info succeeds, the token and protocol are fine and the function is not in the service.
2. **`invalidparameter` is opaque with debugging off.** The message is just "Invalid parameter value detected". The offending path is in `debuginfo`. (`moodle_exception.php:88-99` appends it to `message` only with developer debug plus display.) Nested exceptions add part of the path to `debuginfo` too. **The MCP server must validate arguments client-side** to give a usable message.
3. Policy, password and profile checks are run by `validate_context()` → `require_login(..., preventredirect: true)` (`external_api.php:524-526`), not at authentication. So `core_webservice_get_site_info`, which never calls it, works for a user blocked on nearly everything else. It returns `policyagreed`. `core_user_agree_site_policy` tolerates the policy error (`user/externallib.php:1930-1968`).
4. Site admins skip the policy check (`moodlelib.php:2437-2457`), and so do users with `auth='webservice'` (:2468). Testing only as admin hides these failures.
5. MFA does not block token calls: no cookies means no MFA (`admin/tool/mfa/classes/manager.php:475-479`).

### 4.2 Suggested retry policy

| Class | Codes | Action |
|---|---|---|
| Transient | 503, `upgraderunning`, `sitemaintenance`, network errors | back off; honour `Retry-After`; auto-retry reads only |
| Auth | `invalidtoken`, `wsaccess*` | do not retry; re-authenticate if a login flow is configured |
| Access | `accessexception`, `nopermissions`, `requireloginerror` | do not retry; explain |
| User action | `sitepolicynotagreed`, `forcepasswordchangenotice`, `usernotfullysetup` | do not retry; tell the user which page to visit |
| Input | `invalidparameter` | do not retry unchanged |
| Ambiguous write | timeout, empty body, `invalidresponse` | never blindly retry; there is no idempotency key |

No WS rate limiting or 429 was found in the code read; a front proxy may add it (UNVERIFIED as an exhaustive claim). WS requests get at least 300 s PHP time, 360 by default (`external_api.php:305-308`).

---

## 5. Tokens

### 5.1 `login/token.php`

`login/token.php:33-103`. POST `username`, `password`, `service` (shortname, e.g. `moodle_mobile_app`).

Success: `{"token":"<32 hex>","privatetoken":"<64 chars>"|null}`. `privatetoken` is null unless HTTPS **and** the user lacks `moodle/site:config` (:94-99).

Errors (shape B): `enablewsdescription`, `missingparam`, `servicenotavailable`, `invalidlogin`, `sitemaintenance`, `usernotconfirmed`, `noguest`, `passwordisexpired`, `restoredaccountresetpassword`, `missingrequiredcapability`, `usernotallowed`, `invalidtimedtoken`, `invalidiptoken`, `cannotcreatetoken`, `requirecorrectaccess`/`sslonlyaccess` (wrong base URL; `setuplib.php:691-728`).

- 5.3 rejects credentials in the query string (`codingerror`) and validates the service before the password **[live]**. ≤5.2 accepted GET credentials [diff].
- `appsitecheck` was removed in 5.3 (`../UPGRADING.md:143`).
- Password login does not work for SSO-only users.
- **Token reuse**: returns the newest valid existing token for that user+service (`util.php:366-405`). It is shared with the mobile app or other clients; revoking it logs them out.
- Creation needs `moodle/webservice:createmobiletoken` for the mobile service (granted to all users by default) or `moodle/webservice:createtoken` for others (managers only by default). **Site admins cannot self-create tokens for non-mobile services** (:410-413); an admin must create them in *Server > Web services > Manage tokens*.
- Lifetime `$CFG->tokenduration`, default 12 weeks (`admin/settings/security.php:132-134`). Admin-created tokens have an optional expiry. **There is no refresh and no way for a client to read its token's expiry** via get_site_info.

### 5.2 Mobile launch flow (works with SSO)

`admin/tool/mobile/launch.php`.

1. Open `launch.php?service=moodle_mobile_app&passport=<random>&urlscheme=<scheme>` in a browser.
2. The user logs in by any method.
3. Redirect to `<scheme>://token=<base64>`, decoding to `md5(wwwroot + passport):::token[:::privatetoken]` (:102-116). The client must verify the md5.

Limits for an MCP server:
- The result is only a **custom URL scheme**: the regex on :37 allows scheme characters only, and the location is `"$urlscheme://token=..."`. `http://localhost:port` callbacks are impossible. A CLI would need an OS-registered scheme or manual copy/paste.
- `forcedurlscheme` may override it (:111-114).
- Requires `typeoflogin` = browser/embedded browser, or `auth_oauth2` enabled, or a just-completed login (:69-76). Otherwise `pluginnotenabledorconfigured`.
- `privatetoken` only when just logged in or newly created.

`tool_mobile_get_public_config` (no login; via `service-nologin.php`) returns `launchurl`, `typeoflogin`, `enablewebservices`, `enablemobilewebservice`, `maintenanceenabled`, `identityproviders`, `tool_mfa_enabled` (`admin/tool/mobile/classes/api.php:252-348`) **[live]**. **This is the best unauthenticated preflight.** It includes the canonical `wwwroot`. It does not return the Moodle version.

### 5.3 Private token and autologin

`tool_mobile_get_autologin_key(privatetoken)` (`admin/tool/mobile/classes/external.php:295-356`) returns a one-time key for `autologin.php?userid=&key=&urltogo=`.

- Requires the user agent to contain `MoodleMobile`, HTTPS, mobile service enabled, non-admin user, private token in POST, and one call per 6 min by default (`autologinkeygenerationlockout`). Key TTL 60 s, bound to IP (`api.php:53,541-550`).
- Recommendation: **do not use**. It needs user-agent spoofing and creates full browser sessions. Do not store `privatetoken` at all.
- The same user-agent condition guards QR login tokens (`external.php:640-`).

### 5.4 Service definition and restrictions

Tables: `external_services`, `external_services_functions`, `external_services_users`, `external_tokens`.

- One token = one user + one service + one context (`external_tokens.contextid`, normally system).
- Service flags: `enabled`, `restrictedusers`, `requiredcapability`, `downloadfiles`, `uploadfiles`, `shortname`.
- Per-token: `validuntil`, `iprestriction`. Per authorised user: `validuntil`, `iprestriction`.
- Permissions are always those of the token's user. The service is an allow-list on top; it never grants rights.
- Enabling the mobile service also enables web services and REST and gives `webservice/rest:use` to the authenticated-user role (`admin/classes/setting/setting/enablemobileservice.php:54-69,143-167`). **For a custom service that capability must be granted by hand**; it has no default role (`webservice/rest/db/access.php:29-34`). This is the most common setup mistake.
- Approximate counts from parsing `db/services.php` in 5.3.2: about 729 functions, 406 tagged for the mobile service, 421 with `ajax: true`, 30 without login. A regex count, not runtime. So roughly 320 functions need a custom service.

**Bug: authorised-user expiry is inverted in the REST path.** `webservice/lib.php:1426` reads `su.validuntil IS NULL OR su.validuntil < :now`. For a *restricted* service, a user whose authorisation has a **future** expiry is refused, and an expired one is allowed. The upload/download path has it right (:161), so files work while functions fail with `accessexception`. Same line in every branch from 4.1 to 5.3 [diff]. Source-read, not reproduced live. Setup docs should say: leave "Valid until" unset on authorised users and put expiry on the token.

---

## 6. Discovery: what may this token call?

`core_webservice_get_site_info` (`webservice/externallib.php:63-232`) returns:

- `functions: [{name, version}]`: **every function in the token's service**, from `external_services_functions` (:113-116). This is the only reliable list.
- `release` ("5.3.2 (Build: ...)"), `version` (2026100502), `siteurl`, `userid`, `username`, `lang`.
- `downloadfiles`, `uploadfiles`, `usermaxuploadfilesize` (-1 = unlimited), `userquota` (0 = unlimited).
- `userissiteadmin`, `policyagreed` (4.4 or earlier; absent in 4.1 [diff]), `usercanchangeconfig`/`usercanviewconfig` (5.2+), `advancedfeatures`.
- **Secrets**: `userprivateaccesskey` and, for admins on 5.2+, `sitesecret`. **Redact both before anything reaches the model or logs.**

Limits:

- Being listed does **not** mean permitted: the service `requiredcapability`, authorised-user rules, and all function capability checks apply later.
- **No parameter or return schemas are available over REST.** `webservice/wsdoc.php` needs a browser session (:28). The SOAP WSDL lists functions with types, but only if SOAP is enabled, and nested structures lose detail (`webservice/soap/classes/wsdl.php`; exact loss UNVERIFIED).
- So the tool catalogue must be **generated ahead of time from Moodle source per version**, then intersected at runtime with `functions`. Functions reported but absent from the catalogue (third-party plugins) should be exposed through a generic "call function" tool with raw arguments.
- `core_webservice_get_site_info` must itself be in the service. If missing, the call gives `accessexception`; fall back to configuration.
- `functions[].version` is the component version, useful as a cache key together with `version`.

---

## 7. Files

### 7.1 Upload: `POST /webservice/upload.php`

`webservice/upload.php`. Multipart fields: `token`, `itemid` (0 = new draft area), `filepath` (default `/`), and one or more file parts with any names. `filearea` has been ignored since 3.1/3.2 (`webservice/upgrade.txt`).

- Only uploads into the caller's **draft area**. Attach afterwards by passing `itemid` as the draft id to a function such as `mod_assign_save_submission` or `core_user_add_user_private_files`.
- Success: JSON **array** of file records `{component:"user", contextid, userid, filearea:"draft", filename, filepath, itemid, license, author, source, filesize}`.
- **Per-file failures are inside that array** as `{filename, errortype: "fileoversized"|"filenameexist", error}` (:108-113, :160-163). Check every element.
- Whole-request failures: shape B (`invalidtoken`, `accessexception` if `uploadfiles` is off, `userquotalimit`, `upload_error_*`).
- The `token` parameter here is `token`, not `wstoken`.
- Uploads need several files in one area: send the first with `itemid=0`, reuse the returned `itemid`.
- Exceeding PHP `post_max_size` empties `$_POST`, so it shows up as `missingparam` for `token` (PHP behaviour, UNVERIFIED live). Check `usermaxuploadfilesize` first.

`core_files_upload` is the inline alternative: base64 `filecontent`, `component=user`, `filearea=draft` only (`files/externallib.php:318-332`). Fine for small files. `core_files_get_unused_draft_itemid` allocates an id.

### 7.2 Download

- `fileurl` values in responses look like `{wwwroot}/webservice/pluginfile.php/{contextid}/{component}/{area}/[{itemid}/]{path}{filename}` when called over WS (`util.php:149-168`).
- Append `token=<wstoken>` (use `?` or `&` as needed). Also `offline=1`, `preview=<mode>`. Needs `downloadfiles` on the service (`webservice/pluginfile.php:46-65`). The query form `?token=..&file=/...` also works via `get_file_argument()`.
- Plain `/pluginfile.php` URLs (e.g. `userpictureurl`) need the path rewritten to `/webservice/pluginfile.php` (`webservice/externallib.php:251-256`).
- `Range` is supported, but see the 206 warning in §4.
- **Never attach the token to a URL whose origin differs from the configured site.** `fileurl` can point elsewhere (external/repository files, `mod_url`), and content authors influence it. Compare origin and base path first. Do not forward the token across redirects.
- `tokenpluginfile.php/{userprivateaccesskey}/{ctx}/...` avoids exposing the WS token. Use only the **path** form: `0 == strpos($relativepath, '/token/')` is also true when `strpos` returns `false`, so the first path segment is always taken as the key and the `?token=&file=` form breaks (`tokenpluginfile.php:41-47`). The key created by get_site_info has no expiry or IP limit (`externallib.php:211`, `moodlelib.php:2978-2988`), so treat it as a long-lived credential. Errors are HTML 404 **[live]**.

Best pattern for MCP: the server downloads and returns content or an MCP resource; **tokenised URLs never reach the model**.

---

## 8. Batching: `tool_mobile_call_external_functions`

`admin/tool/mobile/classes/external.php:508-616`. Unchanged 4.1 to 5.3 [diff].

Request: `requests[i][function]`, `requests[i][arguments]` (JSON string), `settingraw`, `settingfilter`, `settingfileurl`, `settinglang`.
Response: `{responses:[{error, data?: "<JSON string>", exception?: "<JSON string>"}]}`. `data` and `exception` are **double-encoded**.

- Sequential, not parallel. Saves round trips only.
- **Stops at the first error.** `responses` can be shorter than `requests`; missing tail = not executed. No transaction, so earlier writes stay.
- Each function is checked against the token's service (:562); if absent, the exception is only `{errorcode:'accessexception', module:'webservice'}` with **no `message`**.
- Invalid JSON in `arguments` silently becomes `[]` (:556-560).
- No maximum count in code. Bound by PHP time, memory and one slot in the client's concurrency. Suggested cap 10-20.
- Only in the mobile service by default. Custom services must add it explicitly.
- `isset($response['data'])` means a function returning null has `error:false` and no `data`.
- No per-request timezone.
- Validation inside uses JSON types, so real booleans, `null` and `[]` work.

Recommendation: optional optimisation for reads, and the escape hatch for null/empty-array arguments. Do not batch writes by default.

---

## 9. AJAX service

`lib/ajax/service.php`. POST JSON `[{"index":0,"methodname":"...","args":{...}}]`, up to all `ajax: true` functions, needs the `MoodleSession` cookie and `?sesskey=`. Stops at first error when cookies are used.

- `service-nologin.php` works without auth for functions with `loginrequired: false`, also by GET with `args=`.
- Functions with `ajax` unset give `servicenotavailable` **[live]**.
- Response text uses `filter=true` and `pluginfile.php` URLs (:69-74), unlike REST.
- Recommendation: use only `service-nologin.php` for preflight. Session scraping is brittle, bypasses the admin's service allow-list and should not be offered.

---

## 10. Routed REST API (`core\router`) and OpenAPI

Slim-based, `#[route]` attributes on classes in each component's `route\api` namespace (`lib/classes/router/route_loader.php:138-151`). Base `/api/rest/v2` since 4.5 [diff]. URL needs the `/r.php` prefix unless `$CFG->routerconfigured = true` (`../config-dist.php:193-200`, `lib/classes/url.php:680-692`). Try to read the `servers[0].url` from `openapi.json`.

`openapi.json`: OpenAPI 3.1.0, public, ~24 KB **[live]**. No `operationId`s are emitted.

**Complete route list on stock 5.3.2 [live]:**

| Method | Path | Scopes |
|---|---|---|
| GET | `/core/templates/{themename}/{component}/{identifier}` | none, public |
| GET | `/user/{user}/preferences[/{preference}]` | `core_user:user:read:self` |
| POST | `/user/{user}/preferences[/{preference}]` | read:self + update:self |
| GET | `/question/counts`, `/question/banks`, `/question/categories` | `core_course:course:content:read` |
| GET/POST | `/admin/oauth2/server/clients/{client}/...`, `/secrets/revoke` (6 routes) | `core_admin:config:read` + `write` |

By version [diff]: 4.5, 5.0, 5.1 have only templates and preferences. 5.2 adds question. 5.3 adds OAuth2 client admin.

**The v2 API cannot replace classic web services: there are no course, enrolment, grade, assignment or user routes, and no bridge from v2 to external functions.** 25 scopes are declared (course, grades, enrol, user, config), which signals where core is heading, but almost none is used by a route yet.

Quirk: anonymous `GET /user/current/preferences` gives `200 []` **[live]**, so it is not an auth check.

---

## 11. Authentication on v2: PAT and OAuth2 (new in 5.3)

### 11.1 Before 5.3
Cookie session only (no token code in 4.5-5.2 [diff]). Cookie writes need `X-Moodle-Sesskey`.

### 11.2 Personal access tokens (5.3+)
`lib/classes/api/token_manager.php`, `lib/classes/api/repository/api_token_repository.php`.

- `Authorization: Bearer pat_<base64("id/secret")>`. Self-service at `/user/personalaccesstokens.php`, capability `moodle/api:createtoken`, granted to all users by default (`lib/db/access.php:1957-1967`).
- Mandatory scopes, mandatory expiry, max 1 year (presets 7/30/60/90/365 days). Stored hashed, shown once.
- `invalidapitoken` on bad/unknown token **[live]**.
- **Only valid on `/api/rest/v2`.** `webservice/rest/server.php` reads only `wstoken`. A `pat_` value in the WS token setting should give an immediate, specific configuration error.

### 11.3 OAuth2 authorization server (5.3+)
`lib/classes/route/oauth2.php`, `lib/classes/oauth2/hook_callbacks.php`, `league/oauth2-server` 9.4.1. Exists only if Composer packages are installed (:44-49).

- Grants: authorization_code (+ mandatory refresh_token), client_credentials (confidential, system-owned clients only; **runs as the primary site admin**, `lib/classes/user.php:570-582`). No password grant.
- PKCE compulsory for public clients (`client_entity.php`, `oauth2.php:1274-1285`).
- TTL: code 10 min, access 1 h, refresh 1 month (`hook_callbacks.php:66-78`). Refresh rotation is the library default.
- Redirect URIs: HTTPS or loopback HTTP; `http://127.0.0.1` and `[::1]` match on any port, `localhost` does not (`vendor/league/.../RedirectUriValidator.php`).
- Revocation per RFC 7009, form-encoded only.
- Clients are created by an admin with `moodle/site:manageoauth2clients`. **No dynamic client registration and no metadata discovery**: `/.well-known/oauth-authorization-server` is 404 **[live]** and no route defines one. No client-ID metadata document support found.
- Access tokens are JWTs whose audience is the **client id**, not the site or resource (`../vendor/league/oauth2-server/src/Entities/Traits/AccessTokenTrait.php:68`). RFC 8707 `resource` handling was not seen (UNVERIFIED).

**Consequences for MCP.** Moodle's OAuth2 server cannot currently act as the authorization server that MCP clients discover by themselves, and its tokens cannot call classic web services. Remote HTTP deployments need their own authorization layer that maps an MCP identity to a stored Moodle WS token. Keep an auth-provider interface so OAuth2/PAT can be added when v2 grows.

Note: Moodle's long-standing `auth_oauth2` and `core\oauth2\client` make Moodle an OAuth2 **client** (logging in with Google etc.). Unrelated to API access.

---

## 12. Version differences 4.1 to 5.3

The classic REST wire format is effectively **unchanged** from 4.1 to 5.3: `rest/locallib.php` and `rest/server.php` differ only in class imports [diff]. What does change:

| Since | Change | Client action |
|---|---|---|
| 4.0 | User access errors use `moodle_exception` with specific codes instead of `accessexception` (`webservice/upgrade.txt`) | support 4.1+ only |
| 4.1 | XML-RPC removed | ignore |
| 4.2 | `core_external` namespace; get_site_info no longer throws for missing components | catalogue generator must handle both class styles |
| by 4.4 | `policyagreed`, `enablecompetencies`, `enableglobalsearch` in site info | treat as optional |
| 4.5 | namespaced exception class names; router and `/api/rest/v2` appear | match `errorcode` |
| 5.1 | web root moved to `public/` | **URLs do not change**; only source paths for the generator |
| 5.2 | `usercanchangeconfig`, `usercanviewconfig`, `sitesecret`; v2 question routes | redact `sitesecret` |
| 5.3 | PATs, OAuth2 server; token.php rejects GET credentials; auth plugin merely *disabled* (not just `nologin`) now blocks WS (`auth/classes/validate_user.php`, `validate_auth_not_disabled`) | catalogue `wsaccessusernologin` |

Functions, parameters and return fields change every release (`../UPGRADING.md`): e.g. `mod_quiz_get_user_attempts` → `mod_quiz_get_user_quiz_attempts`, `core_course_edit_module` deprecated in favour of `core_courseformat_update_course`. Since unknown parameters are rejected, **sending a parameter introduced in a later version fails on an older site**. The catalogue needs per-version parameter knowledge, or must omit parameters not known to exist on the detected version.

---

## 13. Recommendations

1. One transport: POST, form-encoded, `moodlewsrestformat=json`, token in the body, redirects disabled (`redirect: 'manual'`). On 3xx report "base URL does not match wwwroot" and show the Location origin.
2. A strict, separately tested encoder: booleans to 1/0, drop `undefined`, and raise a clear error (or switch to the batch function) for `null` and required empty arrays.
3. A response classifier in this order: status 403 empty / 503 / 3xx; non-JSON body; JSON `exception`; shape B `error`+`errorcode` on file/token endpoints; warnings; success, including `null`.
4. A normalised error type: `{kind, errorcode, message, debuginfo?, function, hint, retryable}`.
5. Client-side argument validation from the generated catalogue.
6. Start-up handshake: `tool_mobile_get_public_config` (anonymous) → `core_webservice_get_site_info` → intersect catalogue. Cache with a TTL and refresh on `accessexception`.
7. Three read modes: rendered (default), filtered, and `raw=1, fileurl=0` for editing.
8. Redact `wstoken`, `token`, `privatetoken`, `userprivateaccesskey`, `sitesecret`, `key`, `password` in logs and output, including inside URLs.
9. Returned text is written by site users: treat as untrusted (prompt injection).
10. Primary setup path: dedicated custom service + admin-created token. Quick start: mobile service + token.php. Document the `webservice/rest:use` step and the authorised-user expiry bug.
11. Integration tests must run with a non-admin user, with debugging off as well as on, since error codes and messages differ.

## 14. Open questions

- Live confirmation, with real tokens, of: the inverted `validuntil`, expired-token first/second call, the void-function `null` body, empty-array and null via batch, `post_max_size` symptom.
- How much structure the SOAP WSDL retains, and whether it could describe third-party functions.
- Whether an optional companion Moodle plugin (`local_*`) exposing function schemas and an OAuth bridge is in scope. It would solve schema discovery for third-party plugins.
- Oldest supported Moodle version. 4.1 is feasible at the wire level; the cost is in the catalogue.
