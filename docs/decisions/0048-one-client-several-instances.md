# 0048 — One client, several instances

**Status: Accepted** (11 November 2026; proposed the same day). Nothing to build until a client asks. Builds on [0001](0001-what-shade-is.md) (point 7: a client can always leave;
point 8: one instance per client), [0002](0002-an-instance-anywhere-docker-runs.md) (point 13: scaling, and the
rejected alternatives on sharding and multi-tenant instances), [0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)
(Postgres is the only database of record), [0006](0006-accounts-roles-and-permissions.md) (accounts and signing in),
[0018](0018-privacy-and-the-european-market.md) (finding, exporting and erasing a person) and
[0044](0044-instance-export-and-wordpress-import.md) (the readable export). Nothing in it is built yet, and nothing
needs to be until a client asks: it is written down so the first client who outgrows one instance meets a plan, not
a redesign.

## Context
An instance is one client's SHADE: one image, one Postgres, one Redis, as many containers as it needs (0002 point
13). It grows up first: a bigger server, more `public` containers, a larger Postgres. The one limit that does not
move is the database: one Postgres primary per instance, never sharded (0002, *Rejected alternatives*), and read
replicas only when a client needs them (0002 point 13).

No client is near that limit today. A small or medium business's content, orders and bookings fit one Postgres on one
server for a long time; raw event data (analytics, logs) is the likely exception. But a client may still want more
than one instance for reasons other than size:

- **Several brands, countries or sites**, each with its own team and content.
- **One workload that grows apart from the rest**, such as analytics events or a busy shop.
- **Parts of the business kept apart**, such as a shop and an appointments system run by different teams.

Today every instance stands alone. There is no way for two instances of one client to know each other, no account a
customer could use on both, no reference from an entry on one to an entry on the other, and no privacy request that
covers both. The building blocks for talking between instances exist: read tokens for the content API, signed
outgoing webhooks on the queue (0010), and outgoing calls from plugins through `pluginFetch` to declared hosts
(0008 point 3).

Dimitri, 11 November 2026: there is no client case yet; this is preparation. Several instances stay one client's;
one instance never holds several clients (0002).

## Decision
1. **One instance first.** A client gets one instance and grows it up before out: more containers (0002 point 13),
   the append-only tables partitioned by month (a record of its own when it is built), then read replicas for the
   content API. Several instances are for a reason the client has, not a default.
2. **Three shapes, each with what it needs:**
   - **Separate instances** (per brand, country or site): supported today, nothing new. Each has its own team, users,
     content, backups and updates. Content moves between them by the export and import of 0044, or by a small sync
     over the content API with a read token.
   - **One workload apart**: the way to scale out. One plugin's workload (the analytics plugin's events, say) runs on
     an instance of its own with its own Postgres; the other instances reach it through a link (point 3). Needs the
     links and nothing else.
   - **Split by function** (a shop, a site and appointments, each its own instance, used as one system): allowed only
     once points 4 to 6 are built, and only through links. Point 7 says how it would work.
3. **Linked instances.** A new, small concept, the base of the last two shapes:
   - An admin of each side adds the other on a new **Linked instances** screen: its address, and a token the other
     side made for this link. A link holds two tokens, one each way, each with only the actions the link needs (a
     content read, a webhook subscription, the privacy calls of point 6), sealed with the vault.
   - Each side lists its links, when each was last used and what it may do. Adding, changing and removing a link is
     audited and emailed to every admin, and needs signing in again (0006), as approving a plugin does.
   - Events cross a link as SHADE's signed webhooks; reads cross it as API calls with the link's token. Nothing reads
     another instance's database.
   - A link names the SHADE version range both sides support; the screen warns when one side leaves it.
   - Both sides must be the same client's. SHADE cannot check that; the operator does, and the docs say so.
4. **References across instances** use one format, `shade://<instance address>/<collection or kind>/<id>`, stored as a
   plain value with no foreign key. A reference field may point at a linked instance. Because nothing stops the other
   side from deleting the target, each side checks its references on a schedule and lists the dangling ones on the
   screen, as the media "who uses this?" check does inside one instance; it never deletes anything on its own.
5. **Signing in across instances, per link and only when chosen.**
   - **Users (customers):** off by default. A client who wants one customer account across two instances turns it on
     for that link: one instance becomes the sign-in provider (OpenID Connect) and the other trusts it for users only.
     A client who wants separate accounts per brand leaves it off. Users keep their roles per instance; the provider
     only says who someone is.
   - **The team:** stays per instance (point 8 says why). A client who already has its own identity provider
     (Microsoft Entra ID, Google Workspace) may later use it for the team on every instance, through a generic
     OpenID Connect sign-in, a record of its own; SHADE instances never act as the team's provider for each other.
6. **Privacy across instances.** A request to find, export or erase a person (0018) on an instance with links offers
   to run on every linked instance as well. Each side runs it itself, with its own checks, and answers with what it
   found or did; the instance that started it shows one report. A linked instance that cannot be reached is named in
   the report, and the request stays open for it.
7. **Split by function, if it is ever used**, works like this:
   - The frontend reads each instance's content API. Customers sign in at the provider instance (point 5) and every
     instance accepts that sign-in.
   - Entries point at each other with point 4's references: an order names a product on the shop instance and a page
     on the site instance.
   - Work that touches two instances is an event, never a shared transaction: the shop sends `order.paid`, the
     appointments instance books the slot. Each receiver handles the same event twice without harm (it keeps the ids
     of the events it applied), and an event that arrives late is applied in order of its time.
   - Each instance is backed up and restored alone. After a restore, the restored side asks its links to send again
     the events from the time of the backup on. That needs each side to keep the events it sent for as long as backups
     are kept (0035's retention), which the queue (0026) does not do today: to be built with this shape.
   - Each team signs in to its own instance; a person in two teams has two team accounts (point 5).
8. **Why the team does not share a sign-in between instances.** One sign-in for a team member across instances means:
   - **A larger blast radius.** One stolen password, session or second factor opens every instance, not one.
   - **One instance that must never fall.** If the provider instance is down or compromised, nobody can sign in to any
     instance, or an attacker can sign in to all of them. Each instance would need a local admin account kept for
     emergencies, which is a second way in to guard.
   - **Tokens that must not travel.** Every instance must check that a token was made for it (issuer and audience), or
     a token from one instance works on another.
   - **Roles that must stay local.** The provider may say who someone is, never what they may do: an admin on one
     instance must not become an admin on another. Each instance keeps its own roles and `can()`.
   - **Signing in again must still mean it.** `confirmIdentity` (0006) guards plugin approval, backup downloads and
     exports; across a provider it has to ask the provider for a fresh second factor and check that it got one.
   - **Handover gets harder.** A client who leaves takes instances that depend on a provider they must also take, or
     replace.
   One place to switch off a leaving team member is the one real gain, and a client's own Entra ID or Google Workspace
   gives it without SHADE becoming the provider (point 5).

## Rejected alternatives
- **Sharding one instance's database.** Still rejected (0002): it breaks transactions, foreign keys, the references
  registry and privacy's find and erase, for a size no small or medium business reaches.
- **Several clients in one instance.** Still rejected (0002): one bug would show one client's data to another, and a
  client's backup, export and deletion would no longer be whole.
- **Instances reading each other's databases.** Fast, but it ties both sides to one schema version and skips every
  permission check. Links go through the API and webhooks.
- **Declining the split by function outright.** Simpler, and no client needs it now. Kept, behind points 4 to 6,
  because a client who outgrows one database through one part of the business should have a path that does not
  start with a rewrite; nothing is built until one does.
- **One sign-in for the team across instances, with an instance as provider.** Point 8.
- **Shared customer accounts always on, or never.** Brands of one client differ: one wants a single account, the other
  wants its customers kept apart. Per link, chosen.

## Threat model
| Threat | Mitigation | Test |
| --- | --- | --- |
| A link added to an instance of another client, or of an attacker | Adding a link needs an admin on both sides, signing in again, and a token made by the other side; audited and emailed to every admin | to be built |
| A link's token used for more than the link needs | Each side's token holds only the link's actions; sealed with the vault; listed with its last use | to be built |
| A forged event across a link | Events are SHADE's signed webhooks; the receiver checks the signature and the link | to be built |
| The same event applied twice, or late, after a retry or a restore | The receiver keeps the ids of applied events; events applied in order of their time | to be built |
| A user token from one instance accepted by another | The provider's tokens name their audience; each instance accepts only its own, and only on links with shared users on | to be built |
| A user's roles carried from one instance to another | The provider says who someone is; roles and abilities stay per instance | to be built |
| A privacy erase that misses a linked instance | The request runs on every link and stays open for one that cannot be reached; the report names it | to be built |
| A dangling reference shows deleted content | References are checked on a schedule and listed; frontends treat an unreadable reference as missing | to be built |

## Consequences
- Nothing changes until a client asks. The first shape is supported today and the docs can say so.
- Building the second shape means links: a screen, a table of links with sealed tokens, link-scoped tokens and the
  webhook subscription across a link.
- Building the third means links, the reference format and its check, shared users per link (OpenID Connect provider
  and client, through Better Auth), privacy across links, and events that tolerate being sent twice.
- The team's sign-in stays per instance. A generic OpenID Connect sign-in for the team with the client's own provider
  is its own record, for clients on Microsoft 365 or Google Workspace.

## Revisit when
- A client outgrows one instance: measure first (the load test on the staging instance), then choose the shape.
- A client has several brands that want shared customer accounts.
- Read replicas or partitioning stop being enough for one workload.

## Answered (11 November 2026)
Dimitri accepted every proposed answer on 11 November 2026. There is no client case yet; the record is preparation.

1. **Split by function:** keep it allowed behind points 4 to 6, or decline it until a client proves one workload apart
   is not enough? [Proposed: keep it, nothing built until a client needs it.]
2. **Shared customer accounts per link, off by default** (point 5)? [Proposed: yes.]
3. **The team stays per instance; a client's own provider later, through a record of its own** (points 5 and 8)?
   [Proposed: yes.]
4. **Links need an admin on both sides and signing in again** (point 3)? [Proposed: yes; a link is as strong as a
   plugin approval.]
5. **The reference format** `shade://<address>/<kind>/<id>` (point 4)? [Proposed: yes; the address changes only when an
   instance moves, and the docs say how to update references then.]
6. **Write the partitioning of the append-only tables as its own record now,** or when the load test shows the need?
   [Proposed: with the load test.]

### Delayed or declined, and why
- Delayed: everything in points 3 to 7. Nothing is built until a client outgrows one instance or wants shared customer accounts.
- Declined: one sign-in for the team across instances with an instance as provider (point 8). A client's own provider comes through a record of its own.
- Delayed: the partitioning record, until the load test on the staging instance shows the need (question 6).

## History
- 11 November 2026: proposed.
- 11 November 2026: accepted by Dimitri.
