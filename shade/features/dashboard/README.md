# Dashboard layouts

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

What the dashboard's modules and layouts are (decision 0012 point 22): a list of modules, each with a size and settings, an
instance default that admins set and a layout of each team member on top of it.

## Code

- Shared: `shade/features/dashboard/shared/dashboard.ts`: `DashboardModule`, `SaveDashboardLayoutInput`,
  `DashboardLayoutView`, `DASHBOARD_SIZES` (`small`, `medium`, `wide`) and `MAX_DASHBOARD_MODULES` (24).
- Table: `shade/features/dashboard/server/dashboard.sql.ts`: `dashboard_layouts`:
  one row per team member (`owner_id`, cascade) and at most one without an owner, the instance default.
- Services: `shade/features/dashboard/server/dashboard.ts`: `getDashboardLayout` (own, else the default, else
  `built-in` with no modules, which the admin builds from the modules it knows), `saveDashboardLayout` and
  `resetDashboardLayout`. Only a team member in person: FORBIDDEN for tokens, plugins, services and the system. The
  default (`scope: 'default'`) needs `settings.update`. Core modules (`core:*`) take no settings; an installed plugin's
  widget settings are checked against its fields (`settingsSchema`, plugin manager's front door); modules of plugins
  that are not installed are kept as they are. A save locks `dashboard:<owner or default>` first, so two first saves
  at once take turns and the second replaces the first. Audited as `dashboard.update` and `dashboard.reset`, target type
  `dashboard`, target id the member's id or `default`.
- Core's module "Edited lately" (`core:edited-lately`, decision 0012 point 22.1): `server/edited-lately.ts`,
  `editedLately` (a team member's only), on the entries' `recentEntries` (`features/entries/server/recent.ts`: the ten
  entries changed last across the collections the viewer may read, never one in the trash, the title only), as
  `EditedEntry`; its component is `apps/admin/app/components/dashboard/DashboardEditedLately.vue`, registered in
  `useDashboardModules` (in the default layout).
- Module ids are `core:<name>` or `<plugin>:<id>`; the plugins' modules are their manifest's `admin.widgets` entries
  (`description`, `sizes`, `size` as the default, `small` when left out, `inDefault`, default true, and `settings`, which
  the component gets as the prop `settings`; `large` became `wide` directly in `contract.json` before 0.1.0). Which
  modules a team member may see: `useDashboardModules`. The editor (Customize):
  `apps/admin/app/components/dashboard/DashboardEditor.vue`.
- API: `GET`, `PUT` and `DELETE /api/dashboard/layout` (`?scope=own|default` on delete) and
  `GET /api/dashboard/edited-lately`, `apps/api/src/http/controllers/dashboard.ts`.

## Tests

- `shade/test/features/dashboard/server/dashboard.test.ts` (Postgres): the built-in layout, own and default layouts,
  permissions, fallbacks and reset, other members' layouts, the limit of 24 modules, module ids, settings of core and
  plugin modules, and who may call at all.
- `shade/test/features/dashboard/server/edited-lately.test.ts` (Postgres): the ten entries changed last, everyone's,
  newest first, with who and when; none in the trash; only readable collections; tokens refused.
- `e2e/tests/dashboard.spec.ts`: the layouts, customizing, core's modules ("Edited lately" in the built-in layout, linked,
  without the trash).
