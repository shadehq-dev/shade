# 0019 — A small kernel, first-party modules and flavours

**Status: Proposed** (2 December 2026). Nothing of it is built. It would replace what is left of the trust refactor
of [0002](0002-what-belongs-in-core.md) point 7, and the shapes of the one permission model and the one event bus where
they differ from points 1, 8 and 9 below. It would amend [0001](0001-what-shade-is.md) points 3, 4 and 5;
[0002](0002-what-belongs-in-core.md) points 1, 5, 7, 12 and 19; [0003](0003-the-code-and-the-api.md) points 3, 5, 8
and 20; [0004](0004-an-instance.md) points 1, 3, 4, 7, 10 and 12; [0005](0005-releases-docs-and-the-native-flake.md)
point 10; [0006](0006-programs-and-shade-desk.md) points 2.4 and 2.6; [0007](0007-postgres-and-redis.md) points 2, 3
and 5; [0008](0008-content.md) points 1 and 9; [0009](0009-signing-in.md) point 22; [0010](0010-permissions.md)
points 1, 6 and 7; [0011](0011-trusted-and-untrusted-plugins.md) points 1, 2, 4 to 8, 10 and 19;
[0012](0012-the-plugin-sdk-and-how-plugins-connect.md) points 2, 4, 7 and 22;
[0013](0013-capabilities-shade-gives-plugins.md) points 12, 16, 17 and 21; [0014](0014-one-event-bus-and-realtime.md)
points 4, 5 and 7; [0017](0017-privacy-and-the-european-market.md) point 7;
[0018](0018-errors-alerts-and-security-testing.md) point 6; and in the official plugins' own records,
[website:0001](https://github.com/shadehq-dev/shade-plugin-website/blob/main/docs/decisions/0001-website-editing-is-an-official-plugin.md)
points 1 and 20 and the others' lines on being installed. Each amendment is made in the pull request that builds it,
not before. The plan is shade-workspace `plans/restructure-kernel-modules-flavours-2026-12-01.md`; the audit that
maps every part of SHADE to its module and flavour, with the evaluation's performance items and gaps, the measured
baseline and the open questions, is shade-workspace `plans/restructure-audit-2026-12-02.md`, kept there because the
baseline is internal. Changes: [history](history/0019.md).

## Context
SHADE is cut in horizontal layers today ([0003](0003-the-code-and-the-api.md) point 5: kernel, foundation, business,
content, content-delivery, management, entry). The layers keep imports in order, but they don't say what an instance
is made of. A shop and a practice's booking site run the same set of parts, and swapping one part for another means
touching every layer it crosses. Official plugins sit outside all of it as installed packages, trusted by a signature
or an admin's approval, while client code can take the same trusted path.

Dimitri asked on 1 December 2026 for one more change of shape before 0.1.0: a small kernel, everything else a module,
instances described as flavours, and the security rules applied in one place so they hold the same way in every
module and flavour. Nothing is in production, so this needs no migration path from the old shape. It changes the
shape only: the stack, the container roles and the features stay.

## What it decides
1. **A small kernel.** "Kernel" means this from now on; the layers of [0003](0003-the-code-and-the-api.md) point 5
   go, and the architecture test holds the new boundaries instead.
   1. It holds identity and sessions, the permission model ([0010](0010-permissions.md)), the event bus
      ([0014](0014-one-event-bus-and-realtime.md)), jobs (queue, schedules, leases, processes), configuration with the
      vault, the module loader with each module's switch and fault boundary, and the scoped data handle (point 8).
   2. Under it, a small runtime library every module may use: errors, logging, traces, metrics, time, ids.
   3. It knows nothing about content, commerce, email, search or the admin, and names no module.
2. **Everything else is a first-party module, in the image.** Users see these modules as built in.
   1. Content, media, search, email, notifications, backups, privacy and retention, audit views, the instance export,
      maintenance and status, the team and accounts, the admin shell and the business layer each become a module.
   2. A module owns its tables, migrations, routes, admin screens, events and policies, and declares itself in a module
      manifest, pure data like today's feature manifests ([0003](0003-the-code-and-the-api.md) point 20.4).
   3. It reaches another module through its front door or the bus, never its tables (that record's point 20.2 holds).
3. **Always on, or switched per instance.** The modules every instance needs stay always on: team, settings, audit,
   privacy and retention, errors, operations, backups, the export, content, media, delivery, email, the admin shell
   and the business layer. Every other module can be switched off without a deploy, keeping its tables, as
   [0003](0003-the-code-and-the-api.md) point 20.5 does for features today.
4. **Official plugins become first-party modules.**
   1. Website, forms, commerce, payments, appointments, editorial, import, analytics, error forwarding and the Dutch
      services keep their own repositories and records, and are built into the image at the version it was released
      with. [0012](0012-the-plugin-sdk-and-how-plugins-connect.md) point 23 holds in full: each owns its data and
      screens and connects to others in the four ways only.
   2. This reverses [0011](0011-trusted-and-untrusted-plugins.md) point 2 ("none is built in"),
      [0001](0001-what-shade-is.md) point 4 ("a fresh instance has no plugins") and [0004](0004-an-instance.md)
      point 7: official modules update with the image, and a fresh instance has its flavour's modules on.
   3. The website plugin's package keeps a release line of its own only for what other plugins build against (its
      starter SDK; [0012](0012-the-plugin-sdk-and-how-plugins-connect.md) point 7 and website:0001 point 20 say so).
   4. The image's list of modules and the flavour manifests live outside core, where the image is assembled, so core's
      code and tests still name no plugin ([0011](0011-trusted-and-untrusted-plugins.md) point 3 holds).
5. **Flavours are module sets.**
   1. A flavour is a manifest: the modules it switches on, their default settings and its starter frontend. The first
      three are website, shop and bookings, all from the same image, so there are no client branches.
   2. Changing a client's flavour switches modules on or off; each module brings its own migrations.
   3. Flavours replace the first-run plugin catalogue ([0011](0011-trusted-and-untrusted-plugins.md) point 10): a new
      instance asks what it is for and answers with a flavour.
   4. Country rules (VAT rates, invoice numbering law, legal retention periods) become small swappable modules beside
      the business layer: EU rules first, never EU only ([0001](0001-what-shade-is.md) point 25).
6. **Two trust levels.** "Trusted" means code that ships in the image and runs in the API's process; nothing else is.
   1. Everything outside the image, client plugins included, runs in the `workerd` sandbox and reaches SHADE only
      through the capability-scoped host API.
   2. Trust by a signature and trust by approval ([0011](0011-trusted-and-untrusted-plugins.md) points 5 and 6) go
      for server packages: one outside the image does not run. A signature on a sandbox package says who made it,
      never more.
   3. Where an official module or a fixture shows the host API is too thin, the host API grows; there is no
      in-process exception.
   4. The trust refactor of [0002](0002-what-belongs-in-core.md) point 7 shrinks to match: one install screen, for
      sandbox packages, with the switch per optional capability.
7. **Programs are a third case, not a trust level.** The client's programs ([0006](0006-programs-and-shade-desk.md)
   point 2) run in containers, so the container isolates them, not `workerd`.
   1. An admin still approves and starts each one, and it reaches SHADE only with its program token on the
      capability-scoped API. The approval keeps its own ceremony, no longer borrowed from plugins.
   2. Running a program in a plain container or under gVisor becomes an isolation setting of the program, never a
      trust level; no program is called trusted. The host's records change with it.
8. **Security at the data boundary.**
   1. No module gets the raw database client; the architecture test makes the import impossible. Every request and
      job gets a scoped data handle carrying the actor, their capabilities and a tenant (point 12).
   2. A module declares the policies of its own entities, and every read and write goes through them. Postgres
      row-level security sits underneath, so a bug in one policy cannot open another module's data.
   3. The permission model of [0010](0010-permissions.md) moves into the kernel as it is, reshaped, never doubled. A
      capability check costs at most one query a request, cached for the request.
9. **Audit and refusals hear the bus.**
   1. The audit log and the refusal recorder ([0018](0018-errors-alerts-and-security-testing.md) point 6) become
      subscribers of the bus instead of calls each feature must remember. Outgoing webhooks stay one subscriber.
   2. An audit entry is still written in the transaction of the change it records, before any other subscriber runs,
      so no change commits without it. This amends [0014](0014-one-event-bus-and-realtime.md) point 7 ("the audit log
      is a record, not a bus").
10. **Declare an entity once, generate the rest.**
    1. A module declares each entity in Zod; from it come the table, the API routes, the permission names, the admin
       list and form views, the export format and the events. Hand-written code is for behaviour, with escape hatches
       for custom routes, custom admin views and hand-written migrations.
    2. The collection generator ([0008](0008-content.md) point 1) is the start: a collection becomes an entity with
       content's behaviour (drafts, versions, languages, publishing).
    3. A field may declare that it refers to another entity or holds personal data. From that the generator keeps a
       references index, a personal-data index and counters, replacing the referrer scans, privacy's text scans and the
       counts on every write; references then hold data, not only questions ([0008](0008-content.md) point 9).
    4. Admin-defined content types stay closed: developers write declarations, admins don't.
11. **Postgres-only small profile, Redis optional.** (to be decided: this step may move to after 0.1.0, since it
    changes no public SDK name.)
    1. Every port of [0007](0007-postgres-and-redis.md) point 3 gets a Postgres driver: the queue with `SKIP LOCKED`,
       messages and realtime fan-out with `LISTEN/NOTIFY`, the cache in unlogged tables, leases, counters and breakers
       in rows. Rate limits fail closed under both drivers.
    2. Valkey stays an optional driver behind the same ports, chosen by an explicit setting, and the staging instance
       stays on it. The small profile becomes one `all` container and Postgres.
    3. `LISTEN/NOTIFY` needs a session connection, so it does not work behind PgBouncer in transaction mode; the
       supported setups have no pooler, and the docs and `doctor` say so. What a wipe loses
       ([0007](0007-postgres-and-redis.md) point 5) is written down for each driver.
12. **A tenancy seam, not tenancy.** One instance stays one business ([0004](0004-an-instance.md) point 1). The scoped
    data handle carries a tenant from the start, leaving room for a schema per tenant later without touching module
    code, but there is exactly one tenant, and that is enforced. No tenant management, routing or billing.
    Organisations ([0009](0009-signing-in.md) points 21 and 22) group accounts inside the one tenant; they are never
    tenants.
13. **What stays the same.** Node, TypeScript, pnpm, Zod 4, Drizzle over postgres.js, PostgreSQL 18, Hono, the Nuxt
    admin with Nuxt UI, Better Auth, `workerd`, one image with the `admin`, `public`, `worker` and `all` roles (only
    `admin` migrates), Apache-2.0, the readable export, Dutch and English, and every security, privacy and backup
    feature. No feature is removed.
14. **How it is built.**
    1. In steps, each leaving every test green, browser and accessibility suites included: the kernel and its
       architecture test, the permission model, the scoped data handle, the bus with audit and refusals, the entity
       declarations, the two trust levels, the Postgres drivers, the flavours, then the modules ported, the website
       flavour first with a full run and restore drill on the staging instance before the rest. Each step amends the
       records it changes in its own pull request.
    2. The scoped data handle may cost at most 10% on the content API and the site pages, measured against the
       baseline; past that the work stops and the trade-off goes to Dimitri. The security scans and the penetration
       test ([0018](0018-errors-alerts-and-security-testing.md) points 9 and 10) run against the restructured code.

## Rejected alternatives
- **Keep the layers and add flavours on top**: a flavour would still be a list of plugins over a core that holds every
  part, and the parts it leaves out would still run their code.
- **Keep trust by signature or approval for packages outside the image**: two ways for outside code to run
  in-process, and a client's plugin could do anything the API can. One boundary is easier to test and to explain.
- **Run the official plugins in the sandbox before 0.1.0**: commerce and payments need personal data, webhooks, the
  queue and account routes; growing the host API that far first would put the release months back, for no gain in
  safety over code SHADE reviews and ships itself.
- **Move the official plugins into `shade`**: their own repositories keep their records, tests and reviews apart, and
  0012 point 23 keeps their data apart; building them into the image needs neither.
- **Give programs a trust level**: a container is a different boundary from `workerd`, and calling it trusted would
  give the word two meanings again.
- **Write audit entries after the commit, as an ordinary durable subscriber**: a crash between the commit and the
  delivery would leave a change without its entry for a while; the audit trail must never lag the change.
- **Drop Redis outright**: busier instances need it for counters and fan-out, and the staging instance already runs it.
- **Multi-tenancy now**: one instance is one business; the seam costs one field, tenancy would cost every module.
- **Generate behaviour too**: rules that differ per entity belong in code a person reviews, not in a declaration.
- **One rewrite**: every step ships with its tests, and the website flavour runs on staging before anything else moves.

## Threat model
| Threat | Answer | Test |
|---|---|---|
| A module reads or writes another module's data, or any data, with the raw client | Modules never get the client; the architecture test refuses the import; policies on every entity | To be built |
| A bug in one module's policy opens another module's rows | Postgres row-level security underneath, by module and tenant | To be built |
| A client's server package runs in-process after signing or approval | The loader runs server code from the image only; anything else is a sandbox package or refused | To be built |
| A sandbox package reaches past its capabilities | The gate and the host API, as today ([0011](0011-trusted-and-untrusted-plugins.md) point 7), with no in-process exception | The sandbox tests in `apps/api/test/sandbox`; new host API parts to be built |
| A change commits without its audit entry once audit hears the bus | The audit row is written in the change's transaction, before the commit | To be built |
| A tenant other than the one is named, or none | The handle refuses any tenant but the instance's, and row-level security checks it again | To be built |
| A flavour change drops a client's data | Switching a module off keeps its tables and rows, as a feature switch does today | To be built (today's switch: `shade/test/kernel/features.test.ts`) |
| Rate limits let a burst through on the Postgres driver | Counters fail closed under both drivers, held by the ports' one contract test | To be built |
| A blanked setting switches drivers without anyone asking | The driver is an explicit setting; a missing or unknown one stops the start | To be built |
| Realtime or the containers' messages stop silently behind a pooler | `doctor` checks that `LISTEN` works; the docs name the supported setups | To be built |
| A program acts as anything but itself | Its token, its declared actions, the content and data APIs only ([0006](0006-programs-and-shade-desk.md) point 2.5) | The programs tests in `shade/test/features/programs/server` |

## Revisit when
- The host API cannot carry a client plugin's need without an in-process path: that need is decided on its own,
  never by bringing trust back for outside code.
- The image's size or start time grows past what a small server holds ([0004](0004-an-instance.md) point 10).
- A client asks for several businesses in one instance.
- The scoped data handle's cost passes 10% on the content API or the site pages.
- An official module needs a fix released between two releases of the image.
