# 0054 — Organisations group accounts: a small core part, one scope kind, never tenancy

**Status: Accepted** (17 November 2026). Built as batch M4 (M4a and M4b, 19 November 2026), its own batch; the first release
doesn't need it. Decided as option (a) of shade-workspace: plans/mvp-readiness-2026-11-15.md ("Decision needed:
organisations (M4)"). It amends [0050](0050-one-permission-model.md) point 9 (the account side gets the `organisation`
condition) and [0011](0011-visitors-routes-and-groups.md) points 5, 6 and 13 (data owned by an organisation, and the
`organisation` scope beside plugins' scope tables). It shapes C12: a default role and a profile table must leave room
for an organisation scope.

## Context
One instance runs one business ([0002](0002-an-instance-anywhere-docker-runs.md)). A product built on it for other
companies (a client portal, a B2B shop, a booking tool for practices) still has customers that are companies with
several people. Today:

- **A scope is one plugin's table.** Appointments' `staff` and `manager` roles are scoped to its own locations
  (`account_roles.scope` and `scope_table`, `inScope`, 0011 points 12 to 15). Each plugin that wants "a role within
  a group" makes its own scope table, and no other plugin can use it.
- **Nothing groups accounts.** A company's three people are three accounts. No plugin can say "this order belongs to
  the company", invite a colleague, or erase what a company owned when it leaves.
- **0050 gives the team the shape already.** A team role is grants with conditions, and the `entries` condition
  filters by the member's groups (0050 point 8). Accounts' roles take the same shape with one condition, `scope`
  (0050 point 9), but there is no account-side group.

Dimitri chose (17 November 2026) option (a): a core part, kept small. Option (b), a plugin, would put scoping and
erasure across plugins in a plugin, which [0049](0049-what-belongs-in-core.md) point 1 keeps in core.

## Decision
1. **An organisation is a group of accounts, kept by core's accounts part.** It has a name and members. It is a
   customer company of the instance's business, not a business of its own.
2. **Never tenancy.** One instance is one business, one database and one admin. Organisations get no admin, no
   settings, no content, no plugins, no domain and no data of their own outside plugins' tables. The team sees every
   organisation. A product that needs separate businesses runs an instance each (0002).
3. **Membership: three places.** A member is `owner`, `manager` or `member`, in that rank.
   1. An **owner** may do everything: invite, remove and change anyone's place, rename the organisation and delete it.
   2. A **manager** invites and removes members, and nothing above that: never an owner or another manager, never a
      change of place to manager or owner, never deleting the organisation.
   3. A **member** belongs.
   4. An organisation always has an owner. The last owner can't leave or be removed; they make someone else owner
      first.
   5. When the last owner's account is deleted or erased, the next in rank becomes owner in the same step: the
      longest-standing manager, else the longest-standing member. Only when no one is left is the organisation deleted
      with what it owns (point 7).
   6. An account may belong to several organisations. Memberships are personal data of the account: found, exported
      and erased with it, as account role memberships are (0011 point 12).
4. **Invites by email.** An invite is a membership waiting for an accepted address: an owner or a manager (or the
   team) names an email and a place (a manager invites members only); core sends the link through notify; it lasts 7 days and can be withdrawn. Accepting needs an
   account with that address, confirmed, or signing up with it. The answer to an invite never says whether the address
   has an account. Invites are rate limited per organisation and per inviter.
5. **One scope kind of core's own: `organisation`.** Beside a plugin's own scope tables (0011 point 13), an account role
   may declare `scope: 'organisation'`. A membership of such a role names an organisation the account belongs to;
   leaving the organisation ends it. `inScope` matches it as any scope. The rules of 0011 stay: one ability, one scope
   kind, no nesting, no roles across plugins. Places give no plugin's abilities: they govern membership only. A plugin's
   role per organisation is given there by its owners, or its owners and managers, only where the plugin says so
   (`givenByRank: 'owner' | 'manager'`), to the organisation's members, never to themselves; the team gives it too, to a
   member. (`accounts.roles.give` stays the way a role's own members give lower roles.)
6. **Data owned by an organisation.** The SDK gets `organisationReference(name)`, a column referring to an
   organisation (on delete cascade), and `ownedBy` grows its twin, `ownedByOrganisation(column, account, ability)`: the
   rows of the organisations the account belongs to where its role per organisation gives the ability (with `{ email }`,
   those of every organisation of that address, for a person's export). It is its own function, not `conditionsOf`,
   which stays the team's `entries` condition of 0050: the two sides stay apart. A row the law keeps (an order) uses
   `organisationReference(name, { keep: true })`: the column becomes null when the organisation is deleted, and the row
   copies what it must still say (the organisation's name).
7. **Erasure.** A plugin table with a cascading `organisationReference` must be in a personal data source's tables, or
   the plugin does not load, as for `accountReference` (0011 point 5): the source finds the rows for a person and says
   they are the organisation's (`keepReason`), or erases them. Deleting an organisation first says what goes (its
   members, invitations and each plugin's rows), then every member leaves (ending their roles there), and its rows go
   with it on delete cascade. Erasing a person erases their memberships and what they own themselves, never what their
   organisation owns.
8. **The admin.** The Accounts screen gets Organisations: members, invites and what each plugin keeps for an
   organisation, as panels ([0053](0053-plugins-stay-apart-and-connect.md) point 5). The team's actions are
   `accounts.organisations.read` and `accounts.organisations.manage`, with classes as 0050 gives them.
9. **Organisations and contacts.** A contact is a person before or beside an account
   ([0053](0053-plugins-stay-apart-and-connect.md) point 6); an organisation groups accounts. An organisation holds no
   contacts. An invite names an email address; once accepted, it is the account that is a member.
10. **Accounts and the team never cross.** Organisations are to accounts what team groups are to team members, and they stay
    apart: an account can't hold a team action, a team member is no organisation member (0011).
11. **Built with its accounts.** First an `organisation-probe` fixture following a client portal's flow, then a second,
    official plugin. It stays experimental until that second account adopts it (Q4).

## Rejected alternatives
- **(b) An official plugin** declaring organisation roles through `shares.accountRoles`: scoping and erasure across
  plugins would depend on a plugin being on (0049 point 1).
- **(c) Not now**, saying plainly that products with many customer companies outgrow one instance: it rules out the
  B2B products the MVP card names, for a part that stays small.
- **Multi-tenancy** (an admin, settings or content per organisation): a second product inside one instance, against
  0002's one business per instance.
- **Nested organisations, departments or custom places beyond owner, manager and member**: plugins' own scope tables
  cover groups within a company where a product needs them.
- **The team choosing a new owner when the last one goes**: an organisation would wait on the team with nobody able to
  manage it; the next in rank takes over instead (point 3.5).
- **`admin` for the place below owner**: the word is the team's role (0006); `manager` says what the place does.
- **Organisations of contacts**: a company known only by addresses is a CRM, a plugin of its own.

## Threat model
| Threat | Answer | Test |
| --- | --- | --- |
| A member of one organisation reads another's data | `ownedBy` and `conditionsOf` filter by the account's memberships; without an account they throw, as `ownedBy` does today | `organisation-roles.test.ts` (a forged scope matches nothing) |
| An invite takes over an account or reveals who has one | Accepting needs a confirmed address; the invite's answer is the same either way; invites expire and are rate limited | `organisations.test.ts` (links with and without a confirmed account, limits) |
| An owner widens their own rights | Owners give only roles a plugin lets them give, in their own organisation, never above their own (0011's `accounts.roles.give` rules) | `organisation-roles.test.ts` (never their own, a manager not the owners' roles) |
| A manager removes an owner or another manager, or makes themselves owner | A manager acts on members only and gives no place above member (point 3.2) | `organisations.test.ts` (each Membership's rights) |
| An organisation is left without an owner while it has members | The last owner can't leave or be removed; when their account is deleted or erased, the longest-standing manager, else member, becomes owner in the same transaction; with no one left the organisation is deleted (point 3.5) | `organisations.test.ts` (the next in rank, deleted with its last member) |
| An organisation's data outlives its deletion | Tables with an `organisationReference` must be in an erasing source or the plugin does not load | `organisation-roles.test.ts` (refused without a source; deleted with it) |
| Erasing one person removes their company's records | Erasure of a person reaches their memberships and own rows only | `organisation-roles.test.ts` (the documents stay, `keepReason`) |
| An organisation drifts into a tenant | Point 2: no admin, settings, content or plugins per organisation; the review of each batch checks it | To be built |

## Consequences
- New in core's accounts part: the organisations and memberships tables, invites, the `organisation` scope kind,
  `organisationReference`, `ownedBy`'s organisation twin, the Organisations screen and two team actions.
- C12 is built so a default role and a profile table don't assume a scope is always a plugin's table.
- The glossary gets **organisation** (NL organisatie): a group of accounts, never a tenant.
- The batch plan gets M4 after phase C; the MVP plan's M4 reads "decided (a), 17 November 2026".

## Revisit when
- A client needs separate businesses in one instance: that is a second instance, or a new record.
- Owner, manager and member are not enough for a second account: plugins' roles scoped to the organisation come first.

## History
- 17 November 2026: accepted by Dimitri as option (a) of the MVP readiness plan's M4, to be built after phase C. On
  review the same day he added the `manager` place, kept invites at 7 days, and chose that the next in rank becomes
  owner when the last owner's account goes (point 3).
- 19 November 2026: points 5 to 7 made exact before building M4 (Dimitri's answers through the batch's coordination):
  places govern membership only and a plugin's role per organisation names the lowest place that gives it
  (`givenByRank`); the owned-by twin is its own `ownedByOrganisation`, not `conditionsOf`; a row the law keeps uses
  `organisationReference(name, { keep: true })`; a cascading reference needs a personal data source that lists the
  table (erasing it, or saying it is the organisation's), since a person's erasure never takes an organisation's rows.
  Built in batches M4a (organisations, places, invitations, the screen) and M4b (the scope kind and references).
