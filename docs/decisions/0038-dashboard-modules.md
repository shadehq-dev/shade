# 0038 — Dashboard modules

**Status: Accepted** (11 November 2026). Written from Dimitri's request of 11 November 2026 ("the dashboard should
become a module system with an editor so the user can select modules … allow plugins to create and add modules") and
his choices of the same day (the navigation and dashboard plan, shade-workspace: plans/ui-review-2026-11-08/
nav-and-dashboard-plan.md). Builds on [0009](0009-the-sdk-contract-and-where-plugins-appear.md) (where plugins appear:
`admin.widgets`), which it amends: the widgets part grows into modules.

## Context
The dashboard is a greeting with quick actions, then the plugins' cards (`admin.widgets`, decision 0009): each a Vue
component with a label, a `requires` action and a size (a third, two thirds or the whole width), in the order the
plugins load. Nobody chooses what shows or where: every card an editor may see is there, for everyone the same.

## Decision
1. **Everything on the dashboard is a module.** Core's own (the greeting with quick actions, and later more: what waits
   in the inbox, what was edited lately) and the plugins' (`admin.widgets`, now modules: the shop's open orders, the
   analytics' visits). A module is an id (`core:<name>` or `<plugin>:<id>`), a label and a description for the list it
   is added from, the sizes it allows, its default size, whether it is in the default layout, its `requires`, and
   optional settings (fields, as plugin settings are, decision 0007).
2. **A layout is a list of modules**, each with its size and settings: at most 24, in order, on a 12-column grid.
   Sizes: `small` (4 columns), `medium` (6) and `wide` (12); on narrow screens every module takes the full width. A
   module's settings are checked against its fields when the layout is saved.
3. **Whose layout.** An instance default, which admins set (`settings.update`), and each team member's own on top of
   it, with Reset to the default. Without either, the built-in default: the greeting, then every module in the default
   layout in the order the plugins load, each at its default size.
4. **Stored in Postgres** (`dashboard_layouts`: an owner, a team member or none for the default, and the modules as
   JSON), read and written through `/api/dashboard/layout`. A layout names modules by id only: one whose plugin is off,
   removed, or that the viewer may not see (`requires`) is left out when it renders, and kept, so it shows again when
   it can.
5. **The plugin part.** `admin.widgets` entries gain `description`, `sizes`, `size` as the default size (`small`,
   `medium` or `wide`; `large` becomes `wide`), `inDefault` (default true) and `settings` (fields). A module component
   gets its settings as the prop `settings`. Existing widgets keep working: without `sizes`, a module allows all three.
6. **The editor** (Customize on the dashboard, step D2): add a module from the list (name, description), remove one,
   move it (dragging, or Move up and Move down by keyboard), choose its size among those it allows, and fill in its
   settings; then Save, Save as default for everyone (admins), or Reset to the default.

## Rejected alternatives
- **One layout for everyone, set by admins only.** Simpler, but an editor who handles the shop's orders and one who
  writes posts need different dashboards.
- **Free grid placement (rows and columns per module).** More to build and to keep accessible; an ordered list with
  sizes covers what dashboards need and reads in a sensible order for screen readers and on phones.

## Consequences
- A plugin's widget is a module without changes; one that wants settings or a description adds them.
- Core's dashboard sections move into modules one by one (step D3), and the plugins add theirs in their repositories.
- The layout API is per team member; it never exposes another member's layout.

## Revisit when
- Someone needs more than 24 modules, or rows of different heights side by side.
