# 0054 — An error log and security alerts in core

**Status: Accepted, amended by [0055](0055-plugins-act-as-themselves.md), [0056](0056-where-plugins-appear-in-the-admin.md)** (October 2026). Step 2 of the platform plan (`docs/platform-plan-2026-10-18.md`), agreed with
Dimitri on 18 October 2026.

**Amended by** [0055](0055-plugins-act-as-themselves.md) (a plugin's permission refusals are counted per plugin, with an alert rule of its own). Also [0056](0056-where-plugins-appear-in-the-admin.md) (plugins' admin parts report from editors' browsers through POST /api/errors/plugin-parts, marked as reported by a browser, in groups of their own, counted and never quoted, like site errors).

## Context
Errors were only written to the console. `apps/api/src/http/errors.ts` (`onError`), the hook runner and the plugin
jobs logged with `console.error`; nothing was kept, grouped or reported. A client's software is SHADE, the official
plugins and a plugin of its own (platform plan), and error tracking is one of the things that should stay SHADE's
instead of each client's. Two security signals were missing too:
- a failed sign-in was not recorded one by one, only the rate-limit refusal after ten of them;
- a permission refusal was not recorded at all.

## Decision
1. **A new foundation part, `errors`** (`shade/features/errors`, on the map in foundation, using audit, settings,
   services, email, privacy and retention). Its `error_log` table holds one row per group of the same error:
   - grouped by a fingerprint: where it came from (source and plugin), the error's name and its top five stack frames,
     normalised (no line numbers, hosts, folders or build hashes; the code's own frames before libraries' and Node's);
     an error without frames groups by its message with ids and numbers taken out;
   - first and last time seen, a count, and a count per hour (`error_log_hours`) for the screen's last 14 days;
   - one sample, the latest: name, message, stack, request id, method and path without the query string;
   - its source: `api`, `hook`, `job`, `plugin:<name>`, `sandbox` or `site`, with the plugin and the hook or job;
   - SHADE's version, and when it was resolved and reopened.

   Request bodies, headers, cookies and IP addresses are never passed in. What is kept is scrubbed as well: email
   addresses, IP addresses, query strings, credentials in URLs (`scheme://user:pass@` becomes
   `scheme://[credentials]@`), SHADE's API tokens, bearer and basic credentials, and payment providers' keys
   (`live_…`, `test_…`, `sk_live_…`, `sk_test_…`) are taken out of messages, stacks and paths.
2. **Where errors are caught**, each still logged to the console as well (`apps/api/src/bootstrap/capture.ts` holds
   the process's handlers):
   - `onError`: every 500, and every 503 (`UNAVAILABLE`: the server too busy, such as too many passwords waiting to
     be checked), with the request's id, method and path. The visitors' Better Auth endpoints pass on every error that
     is not one of Better Auth's own refusals (`onAPIError`), so a password that cannot be checked reaches it too,
     instead of only Better Auth's console log;
   - MCP tool calls: an error that is not a `ShadeError` (`source: 'api'`, `scope: 'mcp:<tool>'`); the model still
     only reads "Internal error";
   - the hook runner's `onError` (`source: 'hook'`); a failing `onErrorReported` handler is only logged, so it is
     never reported to itself;
   - `startPluginJobs`' `onError` (`source: 'job'`, with the job's plugin), for core's jobs and the plugins';
   - the plugin loader: a package left out at start, an uploaded plugin that cannot be loaded (`plugin:<name>`), and
     a catalog that does not load at all (`api`, before start-up stops);
   - the sandbox: an uploaded plugin's process that stops by itself, and a sync that cannot start them;
   - the API process's unhandled rejections: logged, recorded (waiting at most a second for the log), and then the
     process stops with exit code 1, as Node's default does, so the container restarts.

   `recordError` never throws: an error log that fails writes to the console and lets the caller carry on. `onError`
   and the MCP server never wait for it, nor for counting a refusal: a slow or broken database must not hold up the
   answer to a request.
3. **The Errors screen**, in the admin's Admin group: groups last seen first (open, resolved or all; by source;
   searchable), each with its sample, its count over the last 14 days and Resolve. A resolved group that happens
   again opens again, marked "Happened again". Two new actions, for admins only, never part of a custom role and
   never over MCP:
   - **`errors.read`**: read the error log, the alerts and which alert rules are on;
   - **`errors.manage`**: resolve and reopen groups, switch alert rules on and off. It is not a `….read` action, so
     an admin's read token never has it.

   Resolving is audited (`errors.resolve`, `errors.reopen`).
4. **Errors from sites.** `POST /api/v1/visitor/errors` takes a browser error (name, message, stack, page path):
   - from the Site URL's origin only: an `Origin` header that is missing or another is refused with 403. Not the other
     frontends of decision 0041 yet (see Revisit). Browsers always send `Origin` on a cross-origin POST, so this keeps
     other sites' pages out; it does not stop a script that forges the header, which the limits below are for;
   - at most 16 KB, 30 reports per IP per ten minutes, validated with `SiteErrorInput`;
   - stored as `source: 'site'`, with the path only. A report of a group the log already has is always counted on
     that group; past 100 new site groups in an hour, a report that would start another group is counted in one
     overflow group instead, so made-up errors cannot fill the log;
   - `@shadecms/client` offers `reportErrors({ visitorUrl })`, which does nothing until the site calls it. It sends
     uncaught errors and unhandled rejections without credentials (`text/plain` with `keepalive`, no preflight), each
     once and at most five per page load.
5. **Two new signals:**
   - each failed sign-in (a refused password, a wrong two-factor or backup code) is audited as `users.login-failed`,
     with the address tried and the IP as a keyed hash, like `users.login`;
   - permission refusals (`FORBIDDEN` from `assertCan`, which now carries the action it refused) are counted per actor
     per hour in `permission_refusals`, by the API when it answers one and by the MCP server. A plugin acting as itself
     is no account: since decision 0055 its refusals carry the plugin and are counted per plugin per hour in
     `plugin_refusals`, by the API and by `recordError` (a plugin's job or hook that failed on one).
6. **Security alerts.** Rules over what core records, checked every minute by the `errors.alerts` job (as the
   system, with the other core jobs, on the admin role):
   - `failed-sign-ins`: ten or more within 15 minutes;
   - `rate-limited`: three or more `protection.rate-limited` entries within an hour;
   - `new-token`: a new API token (`tokens.manage`);
   - `plugins`: a plugin installed (`plugins.install`) or held by its limits (`plugins.limit`);
   - `admins`: a user created as an admin, a role or custom role change, an admin made active again, or a custom role
     created or changed (`roles.create`, `roles.update`);
   - `permission-refusals`: one account refused 20 or more times within an hour;
   - `plugin-refusals` (added by decision 0055): one plugin acting as itself refused 10 or more times within an hour,
     named in the alert ("… by the plugin shop acting as itself, the last one …");
   - `new-error`: a new error group. A site's errors are never quoted: the alert says how many new browser errors
     there are and points to the Errors screen. A server-side error is quoted, scrubbed and cut to 120 characters.

   An alert is listed on the Errors screen and emailed through `sendEmail` to every active admin, in their own admin
   language (the pattern of `plugin-manager/server/turn-off.ts`). At most one alert, and one email, per rule per
   hour: repeats within the hour are counted on the same alert. Each new alert is audited (`errors.alert`). The check
   is one transaction in which every rule runs in its own savepoint: a rule that fails is rolled back alone, and the
   others and the mark of what was checked still commit. Emails go out only after that commit, so a failure can never
   make the same alert go out again a minute later. The job checks on the API's pool, not on the job runner's
   transaction (which only holds the single-runner lock), so it commits before it emails.

   Settings has a section to switch rules on and off (every rule is on until switched off; audited as
   `settings.update` on the `alerts` service). Switching a rule off is emailed to every active admin, so one admin
   cannot silence the alerts unseen. Without email, alerts are only listed.
7. **Retention and privacy:**
   - error groups are kept 30 days after they last happened, at least 7 (`registerRetention`, kind `error-log`), with
     their counts per hour, the permission refusals (per account and, since decision 0055, per plugin) and the alerts;
   - the failed-sign-in audit follows the audit log's period, and the Personal data screen finds those entries by the
     address tried;
   - `registerPersonalData` for the error log records that it holds no personal data, with the reason
     (`keepReason`); the refusals per account and the alerts about an account are registered as security records,
     kept for the error log's period. An alert keeps the accounts it is about (`security_alerts.actor_ids`: the audit
     entries' actor and target user, the refused account), and the Personal data screen finds alerts by that id, never
     by a name that other text could contain.
8. **A hook for forwarding, `onErrorReported`** (camelCase, like core's other hooks), fired after an error is stored,
   without being waited for, with the group and whether it is `new`, `reopened` or a `repeat`. Trusted plugins may
   listen to it; uploaded plugins never hear it (it is not one of `SANDBOX_HOOKS`). The official plugin that forwards
   groups to a self-hosted GlitchTip or Sentry, `shade-plugin-error-forwarding`, comes in the last PR of this step, in
   its own repository: off by default, and site errors only forwarded when the client says so.

### The numbers

| What | Value | Where |
| --- | --- | --- |
| Failed sign-ins that make a burst | 10 within 15 minutes, any accounts | `FAILED_SIGN_IN_BURST` (`alerts.ts`) |
| Rate-limit refusals that count as repeated | 3 within an hour | `RATE_LIMITED_REPEAT` |
| Refused actions by one account that make a surge | 20 within the hour | `REFUSAL_SURGE` |
| Refused actions by one plugin acting as itself that make a surge (decision 0055) | 10 within the hour | `PLUGIN_REFUSAL_SURGE` |
| One alert and one email per rule | per hour; repeats within it are counted on the alert | `ALERT_THROTTLE_MS` |
| How often the rules are checked | every minute | `ALERTS_INTERVAL_MS`, job `errors.alerts` |
| Lines an alert keeps, accounts it keeps | 10, 100 | `alerts.ts` |
| A server-side error's message in an alert | at most 120 characters, scrubbed | `alerts.ts` |
| New site groups per hour before the overflow group | 100 | `SITE_GROUPS_PER_HOUR` (`errors.ts`) |
| Site error reports | 16 KB each, 30 per IP per ten minutes | `SITE_ERROR_BODY_LIMIT`, `routes/visitor.ts` |
| Site reports per page load (`reportErrors`) | 5, each different error once | `maxPerPage` |
| Fingerprint frames | 5 | `FINGERPRINT_FRAMES` |
| Kept message, stack, path | 2,000, 10,000 and 500 characters | `MAX_MESSAGE`, `MAX_STACK`, `MAX_PATH` |
| Error groups kept | 30 days after last seen, at least 7 | retention kind `error-log` |
| Wait for the log on an unhandled rejection | 1 second, then exit code 1 | `UNHANDLED_REJECTION_WAIT_MS` (`capture.ts`) |
| Passwords waiting to be checked | 50 per line (editors, visitors), 10 seconds each, then 503 in the log | `PASSWORD_HASH_LINE` (`crypto.ts`) |

## Earlier decisions and what changes
- **0012** (foundation services): the error log joins the foundation services. Its rule "a service is built together
  with the first plugin that needs it" has an exception here: core needs it itself.
- **0026** (retention): the table gains *Error log, 30 days, at least 7*. The audit log's row now covers failed
  sign-ins.
- **0016** (Better Auth): sign-ins are audited as `users.login`, and now failures too, as `users.login-failed`.
- **0019** and **0029** ("no outside services"): unchanged by default, since everything stays in the instance.
  Forwarding is an opt-in plugin, chosen by the client and pointed at a server the client picks. The plugin's docs say
  to keep it in the EU.
- **0002** (the `admin` and `public` roles): the public role gains one core route, the site error endpoint.

## Consequences
- `recordError` is called from the API, never from a request: a plugin listens to `onErrorReported` instead of
  writing to the log. The plugin SDK does not change in this PR.
- An unhandled rejection still stops the API process, as before, but is now in the log when the container restarts.
- The alert rules read the audit log by action and summary (`Created …` for tokens, `meta.changes.role` and
  `meta.changes.active` for users, `roles.create` and `roles.update`). A service that changes how it audits those
  actions changes what the rules see; `alerts.test.ts` covers each rule and its throttling.
- The `ai` part (MCP) now uses the `errors` part's front door, a part in a lower layer.

## Threat model
What this step has to withstand, and how:
- **Personal data and secrets in the log.** A failing request may carry addresses, passwords, tokens or keys. The
  capture points never pass bodies, headers, cookies or IP addresses; paths lose their query string; `scrub` takes
  addresses, credentials in URLs, tokens, basic credentials and payment keys out of what is kept. Tests feed each in
  and check none is stored.
- **Visitors and other sites writing to the log.** The site endpoint is public. It takes reports from the Site URL's
  origin only (a browser on another site cannot post one), is size- and rate-limited, validated, and stores the path
  only. A forged `Origin` from a script gets through, so a flood of made-up errors ends in one overflow group after
  100 new groups an hour, while groups the log already has keep counting.
- **Visitors writing to the admins' inboxes.** A site error's message is the browser's (or an attacker's) text: no
  alert or email ever quotes it. Server-side messages are quoted scrubbed and short.
- **Who sees and changes the log.** Reading needs `errors.read`, changing `errors.manage`: admins only, never a custom
  role, never MCP, and never a read token. The admin routes need the editor session. Tests refuse editors, an editor
  with every assignable action, read tokens and anonymous callers.
- **Silencing the alarms.** Switching a rule off is audited and emailed to every active admin. A rule that fails
  does not stop the others; an alert is emailed once, after it is stored.
- **The log as a way to slow or break the API.** `recordError` never throws, `onError` and MCP never wait for it, and
  a failing `onErrorReported` handler is never recorded again (no loop). An unhandled rejection waits a second at most
  before the process stops.
- **The privacy screen naming the wrong person.** Alerts are found by the account's id, kept on each alert, not by a
  name that could appear in other text.
- **What is left:** a site report is still text an outsider chose, shown to admins on the Errors screen. It is shown
  as text (Vue escapes it; nothing is rendered as HTML) and only to admins, and the alerts never carry it. Errors
  before the runtime exists stay console-only.

## Revisit
- When a client needs other origins than the Site URL's to report errors (the frontends of decision 0041).
- When the thresholds (ten sign-ins, three refusals, twenty refused actions) prove too noisy or too quiet in use.
