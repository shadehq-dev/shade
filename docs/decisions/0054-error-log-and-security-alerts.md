# 0054 — An error log and security alerts in core

**Status: Proposed** (October 2026). Step 2 of the platform plan (`docs/platform-plan-2026-10-18.md`), agreed with
Dimitri on 18 October 2026. Becomes Accepted when the step lands.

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
   addresses, IP addresses, query strings and API tokens are taken out of messages, stacks and paths.
2. **Where errors are caught**, each still logged to the console as well:
   - `onError`: every 500, with the request's id, method and path;
   - the hook runner's `onError` (`source: 'hook'`); a failing `errors.reported` handler is only logged, so it is
     never reported to itself;
   - `startPluginJobs`' `onError` (`source: 'job'`), for core's jobs and the plugins';
   - the plugin loader: a package left out at start, an uploaded plugin that cannot be loaded (`plugin:<name>`), and
     a catalog that does not load at all (`api`, before start-up stops);
   - the sandbox: an uploaded plugin's process that stops by itself, and a sync that cannot start them;
   - the API process's unhandled rejections. These are now logged and recorded, and the process keeps serving instead
     of stopping (Node's default).

   `recordError` never throws: an error log that fails writes to the console and lets the caller carry on.
3. **The Errors screen**, in the admin's Admin group: groups last seen first (open, resolved or all; by source;
   searchable), each with its sample, its count over the last 14 days and Resolve. A resolved group that happens
   again opens again, marked "Happened again". A new action, **`errors.read`**, for admins only: never part of a
   custom role, never over MCP. Resolving and switching alert rules also need `settings.update`, so an admin's read
   token never changes them. Resolving is audited (`errors.resolve`, `errors.reopen`).
4. **Errors from sites.** `POST /api/v1/visitor/errors` takes a browser error (name, message, stack, page path):
   - from the Site URL's origin only (an `Origin` header that is missing or another is refused with 403);
   - at most 16 KB, 30 reports per IP per ten minutes, validated with `SiteErrorInput`;
   - stored as `source: 'site'`, with the path only; past 100 new site groups in an hour, further different reports
     are counted in one overflow group, so made-up errors cannot fill the log;
   - `@shadecms/client` offers `reportErrors({ visitorUrl })`, which does nothing until the site calls it. It sends
     uncaught errors and unhandled rejections without credentials (`text/plain` with `keepalive`, no preflight), each
     once and at most five per page load.
5. **Two new signals:**
   - each failed sign-in (a refused password, a wrong two-factor or backup code) is audited as `users.login-failed`,
     with the address tried and the IP as a keyed hash, like `users.login`;
   - permission refusals (`FORBIDDEN` from `assertCan`, which now carries the action it refused) are counted per actor
     per hour in `permission_refusals`, by the API when it answers one.
6. **Security alerts.** Rules over what core records, checked every minute by the `errors.alerts` job (as the
   system, with the other core jobs, on the admin role):
   - `failed-sign-ins`: ten or more within 15 minutes;
   - `rate-limited`: three or more `protection.rate-limited` entries within an hour;
   - `new-token`: a new API token (`tokens.manage`);
   - `plugins`: a plugin installed (`plugins.install`) or held by its limits (`plugins.limit`);
   - `admins`: a user created as an admin, or a role change;
   - `permission-refusals`: one account refused 20 or more times within an hour;
   - `new-error`: a new error group.

   An alert is listed on the Errors screen and emailed through `sendEmail` to every active admin, in their own admin
   language (the pattern of `plugin-manager/server/turn-off.ts`). At most one alert, and one email, per rule per
   hour: repeats within the hour are counted on the same alert. Each new alert is audited (`errors.alert`). Settings
   has a section to switch rules on and off (every rule is on until switched off; audited as `settings.update` on the
   `alerts` service). Without email, alerts are only listed.
7. **Retention and privacy:**
   - error groups are kept 30 days after they last happened, at least 7 (`registerRetention`, kind `error-log`), with
     their counts per hour, the permission refusals and the alerts;
   - the failed-sign-in audit follows the audit log's period, and the Personal data screen finds those entries by the
     address tried;
   - `registerPersonalData` for the error log records that it holds no personal data, with the reason
     (`keepReason`); the refusals per account and the alerts that name an account are registered as security records,
     kept for the error log's period.
8. **A hook for forwarding, `errors.reported`**, fired after an error is stored, with the group and whether it is
   `new`, `reopened` or a `repeat`. Trusted plugins may listen to it; uploaded plugins never hear it (it is not one of
   `SANDBOX_HOOKS`). The official plugin that forwards groups to a self-hosted GlitchTip or Sentry,
   `shade-plugin-error-forwarding`, comes in the last PR of this step, in its own repository: off by default, and site
   errors only forwarded when the client says so.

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
- `recordError` is called from the API, never from a request: a plugin listens to `errors.reported` instead of
  writing to the log. The plugin SDK does not change in this PR.
- An unhandled rejection no longer stops the API process. A bug that leaves the process broken shows up in the log
  instead of as a restart.
- The alert rules read the audit log by action and summary (`Created …` for tokens, `meta.changes.role` for users).
  A service that changes how it audits those actions changes what the rules see; `alerts.test.ts` covers each rule.

## Revisit
- When a client needs other origins than the Site URL's to report errors (the frontends of decision 0041).
- When the thresholds (ten sign-ins, three refusals, twenty refused actions) prove too noisy or too quiet in use.
