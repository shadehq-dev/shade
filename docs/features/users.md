# Users and roles

Users are the people (and AI assistants) who work in the CMS: they sign in to the admin to write, publish and
run the site. Every user has one of three fixed roles — **admin**, **editor** or **ai** — and the role decides
what they may do. This page is about these editor accounts; the people who sign in on the public website are
described in [Visitors](visitors.md).

## What users can do

**Admins**
- See every user on the *Users* screen, split into the tabs *Admins*, *Editors* and *AI accounts*, and search
  them by name or email.
- Create a user with a name, email, role and (optionally) a password. Without a password the person cannot sign
  in until an admin sets one with *Set password*. AI accounts never get a password.
- Edit another user's name, email and role.
- *Deactivate* a user (they are signed out everywhere and can no longer sign in or use their tokens) and
  *Reactivate* them later.
- *Set password* for another user; all of that user's sessions end.
- *Reset two-factor* for a user who lost their authenticator app; they sign in with only their password next
  time and can set it up again.

**Every signed-in user (admins and editors)**
- Open *Account* from the user menu: see their own name, email and role.
- Change their own password (current password required). Their other sessions are signed out; this browser
  stays signed in.
- Turn two-factor authentication on or off and manage passkeys — see [Sign-in](sign-in.md).

**AI users**
- Have no password and cannot sign in to the admin. They work only over MCP (the protocol AI assistants use to
  call tools) with an MCP token an admin creates for them — see [API tokens](api-tokens.md).

**From the command line**
- Create the first admin of a fresh instance with the `create-admin` script (see [For developers](#for-developers)).

There is no way to delete a user and no email invitation; see [Open points](#open-points).

## Who may do it

| Action | Permission | Roles |
| --- | --- | --- |
| List and search users | `users.read` | admin |
| Create, edit, deactivate, reactivate, delete a user; set another user's password; reset two-factor | `users.manage` | admin |
| See your own account, change your own password, two-factor and passkeys | none (signed in) | admin, editor |

### What each role may do

Deny by default: an action that is not granted to a role is refused, for every role (also admin) when the
action is not registered at all. The core grants are `ROLE_PERMISSIONS` in `shade/platform/permissions.ts`; the
actions are `CORE_ACTIONS` in `shade/platform/actions.ts`.

| Action | What it covers | admin | editor | ai |
| --- | --- | :-: | :-: | :-: |
| `pages.read` | See pages | yes | yes | yes |
| `pages.create` | Create pages | yes | yes | yes (drafts) |
| `pages.update` | Edit metadata, save drafts | yes | yes | yes |
| `pages.publish` | Publish pages | yes | yes | – |
| `pages.delete` | Delete pages | yes | yes | – |
| `media.read` | See the media library | yes | yes | yes |
| `media.upload` | Upload files | yes | yes | – |
| `media.update` | Edit media details | yes | yes | alt text only |
| `media.delete` | Delete files | yes | yes | – |
| `theme.read` | See the theme | yes | yes | yes |
| `theme.update` | Change the theme | yes | – | – |
| `settings.read` / `settings.update` | Site settings (also email, payments, visitors screens) | yes | – | – |
| `users.read` / `users.manage` | This feature | yes | – | – |
| `tokens.read` / `tokens.manage` | [API tokens](api-tokens.md) | yes | – | – |
| `audit.read` | The [audit log](audit.md) | yes | – | – |
| `deploy.read` / `deploy.trigger` | See and start site builds ([Publishing](publishing.md)) | yes | yes | – |
| `plugins.read` / `plugins.manage` | See and switch plugins | yes | – | – |
| `redirects.read` / `redirects.manage` | [Redirects](redirects.md) | yes | yes | – |

The ai limit on `media.update` (alt text only) is enforced inside the media service, not by the role table.

**Collection actions.** Every collection gets `collections.<slug>.read`, `.create`, `.update`, `.publish` and
`.delete` (registered by `registerCollectionActions`). Admins get all of them. A collection's definition can set
`access` per role; without it, editors get every verb. The ai role gets none of these grants: its access to
collections goes through the collection's `ai` option over MCP (reads and drafts only, never publish or delete).
The layout (navigation and footer) is edited through `collections.navigation.*` and `collections.footer.*` — see
[Collections](collections.md) and [Layout](layout.md).

**Plugin actions.** Plugins add their own actions, named `<plugin>.…`, with default grants in their manifest:

| Plugin | Actions | Granted to editor |
| --- | --- | --- |
| appointments | `appointments.read`, `appointments.manage` | both |
| commerce | `commerce.orders.read`, `commerce.orders.manage`, `commerce.stock.manage` | all three |

Admins always get every plugin action. When a plugin is switched off, its actions (and its collections' actions)
are refused for everyone, admins included, until it is switched back on.

## In the admin

**Users** (sidebar group for running the site, route `/users`; shown only to roles with `users.read`)
- Tabs *Admins*, *Editors*, *AI accounts*, each with a one-line description of the role. The tab is kept in the
  URL (`?role=admin|editor|ai`); the default is *Admins*.
- Search box (*Search name or email…*), a table with name and email, *Status* (*Active* / *Inactive*) and
  *Last login* (or *Never*), and pagination (20 per page) when there are more users.
- Button *New user* (on the AI tab: *New AI account*) opens the *New user* dialog: *Name*, *Email*, *Role*
  (with a short description per role) and, for admin and editor, an optional *Password* ("At least 12
  characters. Leave empty to set it later."). The role starts as the open tab. Without a password, and when email
  is set up, *Send an invitation* is ticked: the new user gets the invitation at once (decision 16).
- Row menu:
  - *Edit*: the *Edit user* dialog with name, email and role (no password field). On your own row the role is
    locked ("You cannot change your own role.").
  - *Set password*: dialog *Set password for {name}*. Disabled for AI users and for your own row (change your
    own on the Account page).
  - *Reset two-factor*: only for users who have two-factor on, not for yourself; asks for confirmation first.
  - *Deactivate* (disabled on your own row) or *Reactivate*.
- Errors from the server (for example the last-admin rule) appear as a toast or in the dialog.

**Account** (user menu → *Account*, route `/account`)
- *Profile* card: your *Name* with *Save name* (decision 17), and your email and role.
- *Email address* card: *New email address* and *Current password*, button *Send confirmation link*. The link goes
  to the new address (valid once, for a day); your current address gets a notice. The address changes only when
  the link is opened (`/confirm-email`, which works without being signed in).
- *Password* card: *Current password* and *New password*, button *Change password*.
- *Security* card: two-factor and passkeys (see [Sign-in](sign-in.md)).

**How the admin hides what you may not do.** `useCan()` (`apps/admin/app/composables/useCan.ts`) runs the same
`can()` check as the server, with the signed-in user's role. The sidebar uses it to hide entries (each has a
`requires` action), and screens use it to hide buttons. The client plugin `apps/admin/app/plugins/plugin-permissions.ts`
registers plugin and collection actions in the browser so `useCan` knows them, and checks re-run when plugins are
switched on or off. A page can also declare the action it needs (`definePageMeta({ can: 'users.read' })`, used
by **Users** and **API tokens**): without it, the route middleware shows "You do not have access to this page."
instead of loading it. Hiding is a convenience only: the API checks every action.

All texts exist in English and Dutch.

## On the website

Nothing directly: users work in the admin. Website accounts are [visitors](visitors.md).

## Rules and limits

- **Email** is trimmed, lowercased and unique (max 254 characters); a duplicate gives "A user with this email
  already exists". **Name**: 1–120 characters after trimming.
- **Passwords**: at least 12 and at most 256 characters, no composition rules (NIST 800-63B). Stored as a
  hash in Better Auth's `auth_accounts` table, never returned by the API or written to the audit log.
- **At least one active admin.** Demoting or deactivating the last active admin is refused ("At least one active
  admin is required"). Concurrent demotions are serialised with row locks, so two admins demoting each other at
  the same moment still leave one.
- **No self-lockout.** You cannot deactivate yourself or change your own role ("You cannot deactivate or change
  the role of your own account"). You can change your own name and email through *Edit*.
- **Admin language.** The language an editor picks in the user menu is also saved on their account (`locale`,
  `PUT /api/account/locale`, audited once per change); until they pick one, the language the admin first opened in
  is saved. Emails to the business reach them in it ([Email](email.md)).
- **Inviting** (row menu *Send invitation*, for active editors and admins; `POST /api/users/:id/invite`,
  `sendInvitation`) emails a link to choose a password, valid once for seven days, in their admin language
  (else the site's). Needs email (CONFLICT otherwise). Audited as `users.manage` "Invited …". Creating a user with
  `invite: true` does the same right after creating (only without a password and not for AI users: VALIDATION;
  without email: CONFLICT before anything is created).
- **Own name and email** (decision 17). `PATCH /api/account/profile` (`updateOwnProfile`) changes your name.
  `POST /api/account/email` (`requestEmailChange`) checks your current password, refuses an address in use
  (CONFLICT) or your own (VALIDATION), and emails the confirmation link; `POST /api/auth/confirm-email`
  (`confirmEmailChange`, public, rate limited like signing in) makes the change. All audited as `users.update`.
- **Two-factor reset** is for other users only: resetting your own is refused (CONFLICT); you turn it off on your
  Account page with your password. Editors can also
  reset a forgotten password themselves ([Signing in](sign-in.md)).
- **Deleting** (row menu *Delete*, after a confirmation; `DELETE /api/users/:id`, `deleteUser`) removes the
  account for good, for example on a GDPR request. Not yourself, and never the last active admin (CONFLICT).
  Sessions, sign-in records, two-factor, passkeys and API tokens go with it; content, media and audit entries
  stay, pointing at no one, and audit entries keep the name they had as the record of who did what. The audit
  entry for the deletion holds the role, not the name or address.
- **Deactivating** ends all of the user's sessions; inactive users cannot sign in and their API tokens stop
  working.
- **Changing a role to ai** ends the user's sessions and removes their password. **Changing a role away from ai**
  revokes their MCP tokens.
- **AI users** cannot have a password (on create, and *Set password* is refused), cannot sign in to the admin and
  have no session, and are the only users whose MCP tokens work.
- Inactive and ai users who try to sign in get the same "Invalid email or password" as a wrong password.
- An edit that changes nothing writes nothing and records no audit entry.
- Audit entries: `users.manage` (create, update with before/after of changed fields), `users.password`,
  `users.security` (two-factor and passkeys), `users.login`, `users.logout`. See [Audit log](audit.md).

## For developers

- **Code**: `shade/features/users/` — `shared/auth.ts` (Role, User, Actor, CreateUserInput, UpdateUserInput,
  UserListQuery, ChangePasswordInput, Password), `server/users.ts` (services), `server/users.sql.ts` (tables),
  `server/auth.ts` (Better Auth setup, decision [0016](../decisions/0016-better-auth.md)),
  `admin/pages/users.vue`, `admin/pages/account.vue`, `admin/components/UserFormModal.vue`,
  `UserPasswordModal.vue`, `AccountSecurity.vue`, `admin/composables/useSession.ts`.
- **Services**: `listUsers`, `createUser`, `updateUser`, `changePassword`, `resetTwoFactor`, `getCurrentUser`
  (plus sign-in, two-factor and token services documented in [Sign-in](sign-in.md) and [API tokens](api-tokens.md)).
- **API routes** (`apps/admin/server/app/routes/admin/users.ts`, `auth.ts`):
  - `GET /api/users` (`search`, `role`, `page`, `perPage`), `POST /api/users`, `PATCH /api/users/:id`,
    `POST /api/users/:id/reset-two-factor`
  - `GET /api/auth/me`, `PUT /api/account/locale`, `POST /api/account/password` (own password, or another user's with `userId`)
- **Tables**: `users` (email, name, role, active, two_factor_enabled, last_login_at, locale…), plus Better Auth's
  `auth_sessions`, `auth_accounts`, `auth_verifications`, `auth_two_factors`, `auth_passkeys`, and `api_tokens`.
  Postgres enum `role` = admin, editor, ai.
- **Permissions**: `shade/platform/actions.ts` (`CORE_ACTIONS`, the `ActionRegistry` interface that plugins extend
  by declaration merging), `shade/platform/permissions.ts` (`ROLE_PERMISSIONS`, `can`, `assertCan`,
  `registerActions`, `registerCollectionActions`, `listActions`). `assertCan` throws UNAUTHORIZED without an
  actor and FORBIDDEN when the role lacks the action. `can` also returns false for actions of plugins that are off
  (`isAvailable` in `shade/platform/plugins/switch.ts`, decision [0011](../decisions/0011-switchable-plugins.md)).
- **Plugin permissions**: a plugin's manifest has `permissions: { actions, grants }`; the plugin loader calls
  `registerActions(name, actions, grants)` at startup. Every action must start with `<plugin>.` and be new
  (otherwise it throws); admin gets every registered action; `grants.admin` is ignored; granting to `ai` is the
  plugin author's explicit choice. The admin repeats the same registration in the browser
  (`apps/admin/app/plugins/plugin-permissions.ts`, from `apps/admin/modules/shade-plugins.ts`). See
  [../plugins.md](../plugins.md).
- **First admin**: `apps/admin/scripts/create-admin.ts`. Run `pnpm create-admin --email … --name …` in
  `apps/admin` (loads `../../.env`), or `node .output/server/cli/create-admin.mjs …` in the production container.
  The password is prompted twice without echo, or piped in with `--password-stdin`; there is deliberately no
  `--password` flag. It calls `createUser` as the system actor via `cli`, so validation and the audit entry are the
  same as in the admin. It can also add further admins. See [../deployment.md](../deployment.md).

## Tests

- `shade/features/users/server/users.test.ts` (Postgres): sign-in and sessions; deactivation ends sessions; the
  last active admin and self-lockout rules; two simultaneous demotions leave one admin; createUser rules
  (duplicate email, ai with password, short password, empty name, FORBIDDEN for editors, UNAUTHORIZED anonymous,
  no password in the audit log); becoming ai removes sessions and password, leaving ai revokes MCP tokens; own
  and admin password changes; listing with filters, pagination and permissions.
- `shade/features/users/server/two-factor.test.ts` (Postgres): turning two-factor on and off, and an admin reset.
- `shade/platform/permissions.test.ts`: what ai, editor and admin may do; `assertCan` errors; `registerActions`
  grants admin automatically, others only when listed, denies unregistered actions and refuses names outside the
  plugin's namespace or duplicates.
- Plugin switch: `shade/plugins/*/server/turn-off.test.ts` and `shade/features/plugins/server/plugins.test.ts`.
- `apps/admin/scripts/create-admin.test.ts`: argument parsing and reading the piped password.
- `shade/features/users/server/password-links.test.ts` also: inviting on create (refused without email, with a
  password or for AI users); own name, and own email confirmed from the new address; no resetting your own
  two-factor.
- `e2e/tests/users.spec.ts`: the three tabs filter by role (and set `?role=`); creating an editor from the
  Editors tab; the invitation ticked by default (and gone once a password is typed); your own role locked; *Set
  password*, then that editor refused the Users and API tokens screens; deactivation ends their session.
  `e2e/tests/users-account.spec.ts`: changing your own name; an email change refused with a wrong password, then sent;
  an invalid confirmation link. `e2e/tests/security.spec.ts`: two-factor and passkeys on the Account page.

## Open points

- Custom roles (roles stored in the database, a Roles screen) are planned as roadmap step 14.2; see
  [../roadmap.md](../roadmap.md). Today the three roles and their grants are fixed in code.
- No e2e test resets another user's two-factor (setting it up needs an authenticator in the browser); the
  Postgres tests cover it.
