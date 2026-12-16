# Dashboard layouts

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

What the dashboard's cards and layouts are (decision 0012 point 22): a list of cards, each with a size and settings, an
instance default that admins set and a layout of each team member on top of it.

## Code

- Shared: `shade/modules/admin-shell/dashboard/shared/dashboard.ts`: `DashboardCard`, `SaveDashboardLayoutInput`,
  `DashboardLayoutView`, `DASHBOARD_SIZES` (`small`, `medium`, `wide`) and `MAX_DASHBOARD_CARDS` (24).
- Table: `shade/modules/admin-shell/dashboard/server/dashboard.sql.ts`: `dashboard_layouts`:
  one row per team member (`owner_id`, cascade) and at most one without an owner, the instance default.
- Services: `shade/modules/admin-shell/dashboard/server/dashboard.ts`: `getDashboardLayout` (own, else the default, else
  `built-in` with no cards, which the admin builds from the cards it knows), `saveDashboardLayout` and
  `resetDashboardLayout`. Only a team member in person: FORBIDDEN for tokens, modules, services and the system. The
  default (`scope: 'default'`) needs `settings.update`. Core cards (`core:*`) take no settings; an installed module's
  widget settings are checked against its fields (`settingsSchema`, module manager's front door); cards of modules
  that are not installed are kept as they are. A save locks `dashboard:<owner or default>` first, so two first saves
  at once take turns and the second replaces the first. Audited as `dashboard.update` and `dashboard.reset`, target type
  `dashboard`, target id the member's id or `default`.
- Core's card "Edited lately" (`core:edited-lately`, decision 0012 point 22.1): `server/edited-lately.ts`,
  `editedLately` (a team member's only), on the entries' `recentEntries` (`modules/content/entries/server/recent.ts`: the ten
  entries changed last across the collections the viewer may read, never one in the trash, the title only), as
  `EditedEntry`; its component is `apps/admin/app/components/dashboard/DashboardEditedLately.vue`, registered in
  `useDashboardCards` (in the default layout).
- Card ids are `core:<name>` or `<plugin>:<id>`; the modules' cards are their manifest's `admin.widgets` entries
  (`description`, `sizes`, `size` as the default, `small` when left out, `inDefault`, default true, and `settings`, which
  the component gets as the prop `settings`; `large` became `wide` directly in `contract.json` before 0.1.0). Which
  cards a team member may see: `useDashboardCards`. The editor (Customize):
  `apps/admin/app/components/dashboard/DashboardEditor.vue`.
- API: `GET`, `PUT` and `DELETE /api/dashboard/layout` (`?scope=own|default` on delete) and
  `GET /api/dashboard/edited-lately`, `apps/api/src/http/controllers/dashboard.ts`.

## Tests

- `shade/test/modules/admin-shell/dashboard/server/dashboard.test.ts` (Postgres): the built-in layout, own and default layouts,
  permissions, fallbacks and reset, other members' layouts, the limit of 24 cards, card ids, settings of core and
  module cards, and who may call at all.
- `shade/test/modules/admin-shell/dashboard/server/edited-lately.test.ts` (Postgres): the ten entries changed last, everyone's,
  newest first, with who and when; none in the trash; only readable collections; tokens refused.
- `e2e/tests/dashboard.spec.ts`: the layouts, customizing, core's cards ("Edited lately" in the built-in layout, linked,
  without the trash).
