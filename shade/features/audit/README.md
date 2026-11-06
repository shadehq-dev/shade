# Audit log

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

What [Audit log](https://docs.shadehq.dev/guide/users-and-security/audit) in the docs is made of in the code, and its tests.

## Code

- **Code:** `shade/features/audit/`
  - `server/audit.sql.ts` — table `audit_log`; `via` uses the `via` enum from `kernel/identity/identity.sql.ts`, and `actor_id` refers to its `team_members` table: audit uses no team code.
  - `server/audit.ts` — `recordAudit(tx, ctx, entry)`, `listAudit(ctx, query)`, `listAuditActions(ctx)`,
    `SYSTEM_ACTOR_ID`, `AuditInput`.
  - `shared/audit.ts` — `AuditEntry`, `AuditQuery` and `AuditAction` (Zod), exported via `@shadestack/core/schema`.
- **API:** `GET /api/audit` and `GET /api/audit/actions` in `apps/api/src/http/controllers/team.ts` (session
  routes; admin role).
- **Writing an entry:** call `recordAudit(tx, ctx, { action, targetType, targetId?, summary, meta? })` inside the
  service's transaction, after the write. Use an action name from `shade/kernel/actions.ts` where one fits, and a
distinct `<area>.<verb>` for an event that is not a permission (`collections.<slug>.unpublish`, `payments.refund`);
put
  ids and before/after values in `meta`, never secrets. The rule "every service records an audit entry" is in
  CLAUDE.md and [Architecture](https://docs.shadehq.dev/developers/architecture).
- **Who is the actor:** `ctx.actor` and `ctx.via`, set by `contextFromSession` (`admin`), `contextFromToken`
  (`api` or `mcp`), `baseContext(runtime, 'api')` for core's user API routes (no actor), the plugin's own actor
  (`pluginActor`, name `plugin:<name>`, decision 0008) for plugins' public and user routes, their schedules, their
  payment handlers (`asPlugin`) and their hooks for another plugin's own work (`forPlugin`), and `cli` for scripts
  and jobs (`apps/api/src/bootstrap/worker.ts`, the kernel's `Scheduler`). `recordAudit` sets `actorPlugin` from a plugin
  actor's role (migration `0002_audit_actor_plugin`); the screen shows *Plugin {name}* (`audit.plugin`) only from it,
  never from `actorName`, and `TeamMemberName` refuses names starting with `plugin:`. Better Auth's database hooks in
  `shade/features/team/server/auth.ts` write `team.login` and passkey entries.

## Tests

Postgres integration tests, and one Playwright test:

- the website plugin's `server/redirects.test.ts` (it was core's `pages.test.ts`) — rename redirects under their own action and
  target; the day filters, the list of recorded actions, a malformed action refused; the publish note.
- `plugins/commerce/server/service.test.ts` — an expired order recorded by the schedule.
- `e2e/tests/audit.spec.ts` — the screen's person, action and day filters.
- `shade/features/team/server/team.test.ts` — sign-in audited once with the user as actor, its IP only hashed;
  sign-out audited once with the user's name; `team.manage` entries never contain the password; editors get FORBIDDEN
  on `listAudit`; filters (`via: 'cli'`, search), system actor stored as `actorId: null, actorName: 'CLI'`,
  newest/oldest order.
- `shade/features/team/server/two-factor.test.ts` — `Turned on two-factor` recorded as `team.security`.
- `shade/plugin-sdk/content.test.ts` and `apps/api/src/routes/plugin-actor.test.ts` — a plugin's writes through the
  content services, from its routes, its job and another plugin's hooks, recorded with no actor id, the name
  `plugin:<name>` and `actorPlugin`.
- `shade/features/team/server/team.test.ts` — no account can be named `plugin:…`, and an actor merely named so is
  recorded with `actorPlugin` null.
- `shade/features/ai/server/mcp/tools.test.ts` — four AI page edits give four entries with the ai user as actor and
  `via: 'mcp'`.
- `shade/features/plugin-manager/server/plugins.test.ts` — `plugins.enable` / `plugins.disable` entries in order.
- `plugins/appointments/server/turn-off.test.ts` — `plugins.export`, `plugins.uninstall`,
  `plugins.backup.download` and `plugins.backup.delete` are recorded.

Most other actions in the tables above have no test asserting their audit entry.
