# Audit log

The audit log is a running record of who changed what, and when. Every important change in SHADE (saving and
publishing content, uploading media, managing users and tokens, changing settings, switching plugins) adds one
line to it, written together with the change itself. It exists so an admin can answer "who did this?" after the
fact, including changes made by the AI over MCP or by scripts.

## What users can do

- **Admins** read the log on the **Audit log** screen, or through the API (`GET /api/audit`), filtered by person,
  action, target, channel or text, newest or oldest first.
- **Everyone else** only writes to it, as a side effect of their work. Editors, the ai role and visitors cannot
  read it.
- Nobody can edit or delete entries through SHADE: there is no update, delete or cleanup service.

## Who may do it

| Action | Permission | Roles |
| --- | --- | --- |
| Read the audit log | `audit.read` | admin |
| Write an entry | none (written by the service that makes the change) | anyone whose change succeeds |

- `audit.read` is a core action (`shade/platform/actions.ts`) that only admin has; editors are explicitly excluded
  ("no audit log", `shade/platform/permissions.ts`).
- `audit.read` is in `MCP_FORBIDDEN_ACTIONS` (`shade/features/ai/server/mcp/tools.ts`): it can never be reached over
  MCP, whatever the ai role's permissions become.
- `/api/audit` sits behind the editor session cookie, so API tokens (read or MCP scope) cannot read it either. See
  [users.md](users.md) and [api-tokens.md](api-tokens.md).

## In the admin

**Audit log** (sidebar, settings group, route `/audit`, needs `audit.read`; `shade/features/audit/admin/pages/audit.vue`):

- A table, newest first, 50 per page: *When*, *Who* (the name at the time; *System* for jobs and the CLI),
  *Through* (Admin, API, AI (MCP), System) and *What* (the summary).
- *Search the summaries* (text in the summary) and a *Through* filter.
- The info button on a row opens *Details*: the action, the target (type and id) and the extra data as JSON.
- The screen is in English and Dutch; the summaries themselves are written by the server in English.

The log can also be read in Postgres: `SELECT * FROM audit_log ORDER BY created_at DESC`.

## On the website

Nothing directly. Some visitor actions (form submissions, appointment bookings, orders and payments) do add an
entry, without a person attached (see below).

## Rules and limits

**What one entry holds** (table `audit_log`, `shade/features/audit/server/audit.sql.ts`):

| Column | Meaning |
| --- | --- |
| `id` | Entry id (uuid). |
| `actor_id` | The user who did it. Null for visitors, for the system actor, and after the user row is deleted (`ON DELETE SET NULL`). |
| `actor_name` | The user's name at the time, copied so the entry stays readable later. Null for visitors. |
| `action` | What happened, e.g. `collections.pages.publish`, `users.login`. Free text, not checked against a list. |
| `target_type` | The kind of thing affected: `pages`, `media`, `user`, `api_token`, `plugin`, ... |
| `target_id` | Its id, when there is one (text, so slugs and SKUs fit too). |
| `summary` | One readable line, e.g. `Published page "About us"`. |
| `meta` | Extra JSON detail (version ids, changed fields, before/after). Comment in the code: "Never secrets." |
| `via` | The channel: `admin` (session in the admin), `api` (read-API token or a visitor route), `mcp` (AI over MCP), `cli` (scripts and background jobs). |
| `created_at` | When it was written. |

Indexes: on `created_at`, on `actor_id`, and on (`target_type`, `target_id`).

**Same transaction as the change.** `recordAudit(tx, ctx, entry)` is a single insert. Services call it inside their
transaction, so an entry exists only if the change committed, and a failing audit insert rolls the change back.
Exceptions that write with `ctx.db` outside a transaction (there is no data change to tie them to, or the change is
made by Better Auth): sign-in, sign-out, passkeys, two-factor on/off, password changes, deploy requests, plugin data
export and backup download.

**The system actor.** `SYSTEM_ACTOR_ID` (`00000000-0000-0000-0000-000000000000`) is a made-up admin actor for code
that runs with no user: `scripts/create-admin.ts` (name `CLI`), plugin background jobs (name = plugin name,
via `cli`), and internal reads "as the system" (name `System`, e.g. following moved pages, listing public products).
It is not a row in `users`, so `recordAudit` stores `actor_id` null and keeps the name. Other services use the same
check when they fill `updated_by` / `created_by` columns.

**Reading** (`listAudit`): newest first by default (`order: 'asc'` for oldest first); filters `actorId`, `action`
(exact, max 100 characters), `targetType`, `targetId`, `via`; `search` matches the summary, case-insensitive, with
`%` and `_` taken literally. Paginated: `page`, `perPage` 1–100 (default 20); the answer carries `total`.
`sort` from the shared list query is accepted but ignored.

**Retention.** Entries older than two years are deleted automatically (at least 180 days; admins can change it). See [Data retention](retention.md).

**Personal data in entries.**
- Deleting a visitor account (GDPR request) records only `Deleted a visitor account` and the visitor's id, no name
  or address (decision [0016](../decisions/0016-better-auth.md)).
- Form and contact-form submissions and appointment bookings are recorded without the visitor's details.
- But some summaries do hold personal data: user emails (`Created user ann@example.com (editor)`,
  `Reset two-factor of …`, `Set password of …`, `Created … token … for <email>`), the customer's name when an
  appointment is canceled (`Canceled the appointment of <name>`), and a free-text refund reason on orders.
  `users.login` stores the raw IP address in `meta.ip` (appointments, by contrast, store only a hash of the IP).
- Passwords, token values and secret settings are never written: `users.manage` tests check the password is absent,
  and service settings record only the names of changed secrets.
- `actor_name` keeps an editor's name after their account is deactivated.

### What is recorded

From every `recordAudit(` call in `shade/` (none in `apps/`). `<slug>` is a collection: `pages`, `posts`, `forms`,
`navigation`, `footer`, `commerce-products`, `commerce-categories`.

**Content** ([collections.md](collections.md), [versions.md](versions.md), [pages.md](pages.md))

| Action | Target type | When |
| --- | --- | --- |
| `collections.<slug>.create` | `<slug>` | Entry or page created (meta: `versionId`). |
| `collections.<slug>.update` | `<slug>` | Saved, including autosave of the page editor and AI drafts (meta: `versionId`). Unchanged saves add nothing. |
| `collections.<slug>.update` | `<slug>` | Text of one language saved: `Saved the en text of …` (meta: `versionId`, `locale`). See [languages.md](languages.md). |
| `collections.<slug>.update` | `<slug>` | Older version restored (meta: `versionId`, `restoredFrom`). |
| `collections.<slug>.publish` | `<slug>` | Published (meta: `versionId`). |
| `collections.<slug>.publish` | `<slug>` | **Unpublished** (`Unpublished …`); only when it was live. |
| `collections.<slug>.delete` | `<slug>` | Deleted (meta: `title`). |
| `forms.submit` | `form` | A visitor submitted a form (via `api`, no actor). |
| `collections.forms.delete` | `form-submission` | A form submission deleted. |

Header and footer are the `navigation` and `footer` collections, so they appear as `collections.navigation.*` and
`collections.footer.*`.

**Media** ([media.md](media.md)): `media.upload` (meta: mime, size, width, height), `media.update` (meta: changed
fields, alt text before/after per language), `media.delete` (meta: filename). Target type `media`.

**Redirects** ([redirects.md](redirects.md)), all `redirects.manage`:

| Target type | When |
| --- | --- |
| `redirect` | Redirect added or removed by hand. |
| `redirect` | A published page was renamed (`(page renamed)`); `target_id` is the page id. |
| `redirect` | A page or item page moved (`(page moved)` / `(item moved)`); `target_id` is the page or item id. |
| `plugin` | Item pages of a plugin being turned off redirected elsewhere. |

**Theme and settings** ([theme.md](theme.md)): `theme.update` (target `theme`) and `settings.update` (target
`settings`, which includes [languages](languages.md)), both with `meta.changed` = the changed setting paths.

**Publishing** ([publishing.md](publishing.md)): `deploy.trigger` (target `deploy`) when someone clicks for a
deploy. Automatic deploys after publishing are not audited here; they are in the deploy log.

**Users, sign-in and tokens** ([users.md](users.md), [sign-in.md](sign-in.md), [api-tokens.md](api-tokens.md)),
target type `user` unless noted:

| Action | When |
| --- | --- |
| `users.login` | Any new session: password, two-factor or passkey (meta: `ip`, `method`). Always via `admin`. Not on a password change's re-issued session. |
| `users.logout` | Signed out (once, even if repeated). |
| `users.security` | Two-factor turned on or off, two-factor reset by an admin, passkey added or removed. |
| `users.password` | Own password changed, or an admin set someone's password. |
| `users.manage` | User created (meta: email, role, whether a password was set) or updated (meta: field changes from/to). |
| `tokens.manage` | Token created or revoked; target type `api_token` (meta: owner id, scope, prefix, expiry). |

**Visitors** ([visitors.md](visitors.md)): `settings.update` with target `service` (visitor accounts switched on or
off) or target `visitor` (account deleted by an admin).

**Foundation services** (same `settings.update` action throughout):

| Feature | Target type | When |
| --- | --- | --- |
| Email | `service` (`email`) | Settings saved (meta: names of changed secrets). |
| Payments | `service` | Settings saved (meta: names of changed secrets). |
| Payments | `payment` | A payment refunded. |
| Analytics | `service` | Analytics switched on or off. |
| Scheduling | `calendar` | Opening hours changed. |

**Plugins** (target type `plugin`, `target_id` = plugin name): `plugins.enable`, `plugins.disable`,
`plugins.settings` (meta: changed settings), `plugins.export`, `plugins.uninstall` (meta: backup id, rows),
`plugins.backup.download`, `plugins.backup.delete`.

**Plugins in the catalog**

| Plugin | Action | Target type | When |
| --- | --- | --- | --- |
| appointments | `appointments.book` | `appointment` | A visitor booked. |
| appointments | `appointments.manage` | `appointment` | An appointment canceled. |
| commerce | `commerce.checkout` | `commerce-order` | Order placed (meta: total). |
| commerce | `commerce.payment` | `commerce-order` | Order paid (notes oversold stock) or another payment status. |
| commerce | `commerce.orders.manage` | `commerce-order` | Order status changed, or refunded. |
| commerce | `commerce.stock.manage` | `commerce-stock` | Stock changed (`target_id` = SKU). |
| contact-form | `contact-form.submit` | `contact-form-submission` | A message received. |
| contact-form | `contact-form.submissions.manage` | `contact-form-submission` | Marked read or unread. |

**Not recorded:** reads of any kind, use of an API token, failed sign-ins and refused requests (see
[protection.md](protection.md)), visitor sign-up, sign-in and self-deletion, page-view hits, scheduling slot
reservations by themselves, and automatic deploys.

## For developers

- **Code:** `shade/features/audit/`
  - `server/audit.sql.ts` — table `audit_log`; `via` uses the `via` enum from `users.sql.ts`.
  - `server/audit.ts` — `recordAudit(tx, ctx, entry)`, `listAudit(ctx, query)`, `SYSTEM_ACTOR_ID`, `AuditInput`.
  - `shared/audit.ts` — `AuditEntry` and `AuditQuery` (Zod), exported via `@shadecms/shade/schema`.
- **API:** `GET /api/audit` in `apps/admin/server/app/routes/admin/users.ts` (session routes; admin role).
- **Writing an entry:** call `recordAudit(tx, ctx, { action, targetType, targetId?, summary, meta? })` inside the
  service's transaction, after the write. Use an action name from `shade/platform/actions.ts` where one fits, put
  ids and before/after values in `meta`, never secrets. The rule "every service records an audit entry" is in
  CLAUDE.md and [../architecture.md](../architecture.md).
- **Who is the actor:** `ctx.actor` and `ctx.via`, set by `contextFromSession` (`admin`), `contextFromToken`
  (`api` or `mcp`), `baseContext(runtime, 'api')` for visitor routes (no actor) and `cli` for scripts and plugin
  jobs (`apps/admin/server/app/runtime.ts`). Better Auth's database hooks in
  `shade/features/users/server/auth.ts` write `users.login` and passkey entries.

## Tests

Postgres integration tests (no Playwright test touches the audit log):

- `shade/features/users/server/users.test.ts` — sign-in audited once with the user as actor; sign-out audited once
  with the user's name; `users.manage` entries never contain the password; editors get FORBIDDEN on `listAudit`;
  filters (`via: 'cli'`, search), system actor stored as `actorId: null, actorName: 'CLI'`, newest/oldest order.
- `shade/features/users/server/two-factor.test.ts` — `Turned on two-factor` recorded as `users.security`.
- `shade/features/ai/server/mcp/tools.test.ts` — four AI page edits give four entries with the ai user as actor and
  `via: 'mcp'`.
- `shade/features/plugins/server/plugins.test.ts` — `plugins.enable` / `plugins.disable` entries in order.
- `shade/plugins/contact-form/server/turn-off.test.ts` — `plugins.export`, `plugins.uninstall`,
  `plugins.backup.download` and `plugins.backup.delete` are recorded.

Most other actions in the tables above have no test asserting their audit entry.

## Open points

- **The screen can't filter by person, action or date** yet (the API can by person, action and target); summaries
  are English on a Dutch admin.
- **Action names are inconsistent:**
  - unpublish is recorded as `collections.<slug>.publish` (only the summary says "Unpublished");
  - restoring a version is recorded as `update` (only `meta.restoredFrom` tells);
  - deleting a form submission is `collections.forms.delete` with target type `form-submission`;
  - a payment refund, a visitor-account deletion and calendar opening hours are all `settings.update`;
  - redirects made by a page rename or move use the page or item id as `target_id` under target type `redirect`,
    and plugin redirects use target type `plugin`.
  Filtering by `action` therefore does not cleanly separate these events.
- `users.login` is always recorded with `via: admin`, and stores the raw IP while other features store a hash.
- Several entries are written outside a transaction (sign-in/out, two-factor, passkeys, passwords, deploy requests,
  plugin export and backup download); a crash between the change and the insert would lose the entry.
- The `action` column is free text; nothing checks that a recorded action exists in `shade/platform/actions.ts`.
- Unverified: whether every plugin job that changes data records an entry (only the plugin services listed above
  were found).
