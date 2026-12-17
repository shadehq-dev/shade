# Audit log

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

What [Audit log](https://docs.shadehq.dev/guide/people-and-security/audit) in the docs is made of in the code, and its tests.

## Code

- **Permissions** (decision 0019 point 1.3): `shared/permissions.ts` declares the audit module’s actions `audit.read`
  and `audit.export` (`defineModulePermissions`), gathered in `shade/exports/permissions.ts`.
- **Code:** `shade/modules/audit/audit/`
  - `server/audit.sql.ts` — table `audit_log`; `via` uses the `via` enum from `kernel/identity/identity.sql.ts`, and `actor_id` refers to its `team_members` table: audit uses no team code.
  - `server/audit.ts` — the audit module's in-transaction subscriber of the bus's audit record (RS4b, decision 0019
    point 9): it writes `audit_log` in the transaction of the change the kernel's `recordAudit` records.
    `recordAudit(tx, ctx, entry)`, `recordAuditAlone(db, ctx, entry)` and `AuditInput` are the kernel's since RS4b and
    are imported from `kernel/events/index.ts` since RS4c — this file is closed to other parts (the architecture
    test refuses an import of it outside the audit module); `listAudit(ctx, query)`, `listAuditActions(ctx)`;
    `screenFilter` (the screen's filters as a condition, which the export shares) and `toAuditEntry`.
  - `server/refusals.ts` — the audit module's immediate subscriber of the refusal (RS4d, decision 0018 point 6): the
    kernel's `recordRefusal` (in `kernel/events/refusals.ts`) emits `kernel.refusal.recorded`, and this subscriber
    writes the entry, one for the first refusal of a subject (`kind`, `subject`) in its window (`windowMs`, a fixed
    window marked on the counters port, `refusal:<kind>:<subject>:<window>`; null records every one), with `reason`
    in `meta`. It never throws: a refusal stands when it cannot be recorded, and the log says why. The API's rate
    limits (`protection.rate-limited`), its incoming webhooks (`protection.webhook-refused`) and the team's failed
    sign-ins (`team.login-failed`, every one) record through the kernel's recorder.
  - `server/export.ts` — the file of an export (decision 0018 point 12): `writeAuditExport(db, query, format, counted?)` reads by
    keyset (`created_at`, `id`, the cursor kept to the microsecond) in pages of `AUDIT_EXPORT_PAGE`, oldest first, and
    writes CSV (byte order mark, RFC 4180, CRLF, `csvCell` puts `'` before a leading `=`, `+`, `-`, `@`, tab or carriage
    return) or NDJSON, the fields in `AUDIT_EXPORT_FIELDS` order; `earliestAuditDay(db)`. No actor: the team's service
    checks first.
  - `server/search.ts` — what other parts ask the log (decision 0003 point 20.2): `countAuditEntries`, `findAuditEntries`, `findAuditSubjects` with an `AuditFilter` described as data, and `purgeAuditLog` (retention's).
  - `shared/audit.ts` — `AuditEntry`, `AuditQuery` and `AuditAction` (Zod), exported via `@shadestack/core/schema`;
    the export's `AuditExportQuery` (the screen's filters, days required, at most `AUDIT_EXPORT_MAX_DAYS`),
    `AuditExportFormat` and `AuditExportOptions` (the format and the query: the options of the kind `audit`).
  - Exporting (decision 0018 point 12) is the kind `audit` of the one way a copy of the instance's data leaves it (the
    team's `server/take-data.ts`, which signs the admin in again, gives the ticket, holds the limits, audits `data.taken`
    and emails every admin, and which the audit part may not use): `shade/modules/team/team/server/audit-export.ts`,
    `auditDataProducer` (options `{ format, query }`, bound to the ticket; ten a day, `AUDIT_EXPORTS_PER_DAY`; the
    factors add `earliest`; the file read twice in one `repeatable read` snapshot, its count and SHA-256 in the audit
    entry, the email (`alerts.audit-exported`) and the copy's result before the first byte, the body's hash checked at
    its end).
    Action `audit.export`: the admin role only; classes `admin`, `in-person` and `reauth`, so no
    custom role, module, token or AI holds it.
  - Admin: the Export button on `admin/pages/audit.vue` opens `admin/components/AuditExportModal.vue`: the format, the
    days and the warning in the admin app's `TakeDataModal` (kind `audit`, `show-result`), which posts a form so the browser
    saves the file as it streams, then shows its count and SHA-256 from `POST /api/instance/data/audit/result`
    (`takeDataResult`, the same admin and session, five minutes). On a phone the list keeps only What: who and when
    show under the summary, and where it came from is in the details.
- **API:** `GET /api/audit` and `GET /api/audit/actions` in `apps/api/src/http/controllers/team.ts` (session
  routes; admin role). Exporting: `/api/instance/data/audit/factors`, `…/options` (a passkey challenge), `…/confirm`,
  `POST /api/instance/data/audit` (the file, with `content-length`, `x-shade-sha256` and `x-shade-entries`) and
  `…/result`, session only (`apps/api/src/http/controllers/take-data.ts`).
- **Writing an entry:** call the kernel's `recordAudit(tx, ctx, { action, targetType, targetId?, summary, meta? })`
  (`kernel/events/index.ts`) inside the service's transaction, after the write — or declare the event's audit line
  (`audit: { action, summary(data) }` on its `defineEvent`, RS4c), and the bus records the entry when the event is
  emitted. Use an action name from `shade/kernel/actions.ts` where one fits, and a
distinct `<area>.<verb>` for an event that is not a permission (`collections.<slug>.unpublish`, `payments.refund`);
put
  ids and before/after values in `meta`, never secrets. The rule "every service records an audit entry" is in
  AGENTS.md and [Architecture](https://docs.shadehq.dev/developers/architecture).
- **Who is the actor:** `ctx.actor` and `ctx.via`, set by `contextFromSession` (`admin`), `contextFromToken`
  (`api` or `mcp`), `baseContext(runtime, 'api')` for core's account API routes (no actor), the module's own actor
  (`moduleActor`, name `package:<name>`, decision 0011) for modules' public and user routes, their schedules, their
  payment handlers and the events they hear (`asModule`), and `cli` for scripts
  and jobs (`apps/api/src/bootstrap/worker.ts`, the kernel's `Scheduler`). `recordAudit` sets `actorModule` from a module
  actor's role; the screen shows *Module {name}* (`audit.plugin`) only from it,
  never from `actorName`, and `TeamMemberName` refuses names starting with `package:`. Better Auth's database hooks in
  `shade/modules/team/team/server/auth.ts` write `team.login` and passkey entries.

## Tests

Postgres integration tests, and one Playwright test:

- `shade/test/modules/audit/audit/server/audit.test.ts` — the day filters (UTC, both ends included), the list of recorded actions, a malformed action refused, `audit.read` needed.
- `shade/test/kernel/events/refusals.test.ts` — 1,000 refusals of one subject in a window make one entry (and the
  hour's exact count is kept), the next window and another subject an entry each; every refusal without a window,
  with its reason; never a throw when it cannot record; the event is never stored or chained, and a plugin's `on`
  for it is refused.
- the website module's (`shade-plugin-website`) `test/server/redirects.test.ts` (it was core's `pages.test.ts`) — rename redirects under their own action and
  target; the publish note.
- `shade-plugin-commerce` `test/server/service.test.ts` — an expired order recorded by the schedule.
- `e2e/tests/audit.spec.ts` — the screen's person, action and day filters.
- `shade/test/modules/audit/audit/server/export.test.ts` — the CSV cell rule and quoting, the fields' order, the export's
  days, every entry read once across pages with ties in the same microsecond.
- `shade/test/modules/team/team/server/audit-export.test.ts` — who may export, signing in again, the ticket, the file and
  its audit entry (count, size, SHA-256, filters, IP only hashed), the export's own entry left out of its file, one at
  a time, ten a day; `apps/api/test/http/controllers/take-data.audit.test.ts` — the routes and their headers;
  `e2e/tests/audit-export.spec.ts` — the dialog, the form post and the hash shown.
- `shade/test/modules/team/team/server/team.test.ts` — sign-in audited once with the user as actor, its IP only hashed;
  sign-out audited once with the user's name; `team.manage` entries never contain the password; editors get FORBIDDEN
  on `listAudit`; filters (`via: 'cli'`, search), system actor stored as `actorId: null, actorName: 'CLI'`,
  newest/oldest order.
- `shade/test/modules/team/team/server/team.two-factor.test.ts` — `Turned on two-factor` recorded as `team.security`.
- `shade/module-sdk/test/server.content.test.ts` and `apps/api/test/http/controllers/modules.actor.test.ts` — a module's writes through the
  content services, from its routes, its job and another module's subscriptions, recorded with no actor id, the name
  `package:<name>` and `actorModule`.
- `shade/test/modules/team/team/server/team.test.ts` — no account can be named `package:…`, and an actor merely named so is
  recorded with `actorModule` null.
- `shade/test/modules/ai/ai/server/mcp/tools.test.ts` — four AI page edits give four entries with the ai user as actor and
  `via: 'mcp'`.
- `shade/test/modules/packages/packages/server/modules.test.ts` — `packages.enable` / `packages.disable` entries in order.
- `shade-plugin-appointments` `test/server/turn-off.test.ts` — `packages.export`, `packages.uninstall`,
  `packages.backup.download` and `packages.backup.delete` are recorded.

Most other actions in the tables above have no test asserting their audit entry.

## Behaviour in detail

Facts the guide used to give, kept here for developers.

- The `audit_log` table (`server/audit.sql.ts`): `id` (uuid); `actor_id` (null for visitors, the system actor, and
  after the team member row is deleted, `ON DELETE SET NULL`); `actor_name` (the name at the time; `package:<name>` for
  a module acting as itself); `actor_module` (set from the actor's role, never from a name; null for people, tokens and
  the system; the screen shows *Module {name}* only from it); `action` (`<area>.<verb>` or longer, lowercase with
  dashes, `AuditAction`, checked by `recordAudit`, which throws on anything else; not a fixed list: events such as
  `team.login` are not permissions); `target_type` (`pages`, `media`, `user`, `api_token`, `plugin`, …); `target_id`
  (text, so slugs and SKUs fit); `summary`; `meta` (extra JSON: version ids, changed fields, before/after; "Never
  secrets."); `via` (`admin` session, `api` read-API token or account API route, `mcp`, `cli` scripts and background
  jobs); `created_at`. Indexes on `created_at`, `actor_id`, and (`target_type`, `target_id`). The log can also be read
  in Postgres: `SELECT * FROM audit_log ORDER BY created_at DESC`. Admin screen route `/audit`,
  `shade/modules/audit/audit/admin/pages/audit.vue`.
- `recordAudit(tx, ctx, entry)` (the kernel's since RS4b, `kernel/events/audit.ts`) emits an audit record on
  the bus, and this module's in-transaction subscriber writes the row inside the service's transaction, so an entry
  exists only if the change committed and a failing audit insert rolls the change back. It refuses a handle that is
  not a transaction, as `emitEvent` does: a service records the entry in the `inTransaction` of its change. Without
  this module loaded, the kernel refuses the record (it throws), never drops it. Where there is no SHADE
  transaction to join, `recordAuditAlone(db, ctx, entry)` writes the entry in a short transaction of its own, right
  after what it records: changes Better Auth makes through its own connection (two-factor on or off, one's own password,
  passkeys, sign-out, an account's address confirmed with the link), an email that went (an invitation, a password,
  confirmation or address link), a change outside Postgres (a breaker reset, a program stopped on its host, a token a
  provider would not revoke), reads and exports whose entry is the only write (personal data looked up or downloaded,
  a module's data or backup, a content export from its read-only snapshot, an update preview, data taken), refusals,
  and the summary of work done in transactions of their own on purpose (a personal data erase, kind by kind; cache
  purges, target by target). A crash between such an event and the insert loses the entry, by design. A sign-in,
  SHADE's half of an account's confirmation by a new password and of an account deleting itself are written with their
  entry in one transaction. Modules have no `recordAuditAlone`: a read that only records an entry opens one with
  `inTransaction(ctx, inTx => recordAudit(inTx.db, ctx, entry))`.
- The system actor: `SYSTEM_ACTOR_ID` (`00000000-0000-0000-0000-000000000000`) is the actor id for code that runs with
  no user; it is not a row in `team_members`, so `recordAudit` stores `actor_id` null and keeps the name. Core's own
  work acts as the `system` role named `system: <work>` (via `cli`); a module's schedules, routes for visitors and
  anyone, payment handlers and the events it hears use the same id with role `plugin`, name
  `package:<name>` and `actor_module` set. Other services use the same check when filling `updated_by` / `created_by`
  columns.
- Reading (`listAudit`, `GET /api/audit`, session only, so API tokens cannot read it): newest first by default (`order:
  'asc'` for oldest first); filters `actorId`, `action` (exact, max 100 characters), `targetType`, `targetId`, `via`,
  `from` and `to` (days as `2026-10-01`, UTC, both inclusive); `search` matches the summary case-insensitively with `%`
  and `_` taken literally. Paginated: `page`, `perPage` 1–100 (default 20), the answer carries `total`; `sort` from the
  shared list query is accepted but ignored. `listAuditActions` (`GET /api/audit/actions`) gives the actions recorded
  so far, A–Z. `audit.read` is in the `admin` class (the AI's ceiling refuses it); editors are
  explicitly excluded in `shade/kernel/permissions.ts` ("no audit log").
- Target types and meta per action: content `collections.<slug>.*` target `<slug>` (meta `versionId`; a language save
  also `locale`; restore `restoredFrom`; publish the `note`; delete `title`); media target `media` (upload meta mime, size, width, height; update changed fields and
  alt text before/after per language; delete filename); redirects `redirects.manage` target `redirect` (moved:
  `target_id` the redirect, `meta.pageId` or `meta.itemId`; a module being turned off: no `target_id`, `meta.plugin`
  and `meta.redirectIds`); `website.theme.update` target `theme`, `settings.update` target `settings`, both
  `meta.changed` = changed setting paths; `rebuild.trigger` and `build.report` target `rebuild` (build meta `ok`,
  `startedAt`, `rebuilds`); team actions target `user` (`team.login` meta `ipHash`, `method`; `team.login-failed` meta
  `email` lowercase or null for a code, `ipHash`, `method` `password`/`two-factor`/`backup-code`); `tokens.manage`
  target `api_token`; accounts on/off `settings.update` target `service`, `accounts.*` target `user`; email and
  payments settings `settings.update` target `service` (`email`); `payments.refund` target `payment`;
  `calendars.hours.update` target `calendar`; modules target `plugin` with `target_id` the module name
  (`packages.uninstall` meta backup id, rows, `formConnections`, `failedDeliveries`); appointments target `appointment`;
  commerce `commerce-order` (checkout meta total), `commerce.stock.manage` target `commerce-stock` (`target_id` = SKU);
  `commerce.orders.expire` via `cli`, system actor; refund reason in `meta.reason`; `errors.resolve`/`errors.reopen`
  target `error` (meta source, count); `errors.alert` target `alert` (meta rule, count); alert rules `settings.update`
  target `service` `alerts` (meta `changed`); `audit.export` target `audit_log`, no `target_id` (meta `format`, `query`,
  `entries`, `bytes`, `sha256`, `ipHash`). `team.manage` tests check the password is absent from entries.
