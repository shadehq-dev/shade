# 0036 — Custom roles

**Status: Accepted, amended by [0055](0055-plugins-act-as-themselves.md), [0070](0070-visitor-groups-declared-by-plugins.md)**

**Amended by** [0055](0055-plugins-act-as-themselves.md) (the plugin role: it can't get a custom role; its rights come only from its declared grants), [0070](0070-visitor-groups-declared-by-plugins.md) (a new action, `visitors.groups`, in the admin role and among what stays with admins, never part of a custom role).

Roadmap step 14.2, chosen by Dimitri in October 2026: "roles stored in the database, chosen per action on a Roles
screen (e.g. 'Blog editor: only posts'). Admin stays fixed; the ai role keeps its hard limits."

## Decision
- **A custom role is a named set of actions**, stored in the database (`custom_roles`): a key (`blog-editor`), a
  name, a description and the actions it allows. Admins create, change and delete them on a **Roles** screen.
- **It replaces an editor's defaults.** A user keeps one of the three fixed roles. An *editor* can also be given a
  custom role; their permissions are then exactly that role's actions, nothing else. Without one, an editor keeps
  the editor defaults. Admins and AI users cannot get a custom role: admin stays everything, and `ai` keeps its
  hard limits (decision 0016 and the MCP rules).
- **What can be chosen**: every registered action, the core ones, each collection's (`collections.<slug>.<verb>`)
  and those of the plugins, except what stays with admins: users and their roles (`users.*`), API tokens
  (`tokens.*`), the audit log, site settings (`settings.update`) and plugins (`plugins.*`).
- **Deny by default stays**: an action a role does not list is refused, actions of plugins that are off are refused
  as before, and an action that no longer exists (a removed plugin) is ignored.
- **It takes effect at once**: the API reads the roles at start, after each change and every few seconds (other
  processes), like the plugin switch. A user's permissions follow their role on their next request.
- **A role in use cannot be deleted**: its users are listed first, to move them.
- Every change is in the audit log (`roles.create`, `roles.update`, `roles.delete`, and `users.update` when a user's
  role changes).

## Consequences
- New table `custom_roles`, new column `users.custom_role`; the actor carries the custom role's key.
- The admin's own permission checks (`useCan`) get the signed-in user's role actions from `/api/auth/me`.
- Review workflows (14.3) build on this: a role that may update but not publish.
