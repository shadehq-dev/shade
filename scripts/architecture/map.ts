/*
 * The layer map of SHADE's core (`shade/`): every part, its layer, and what it may use (decision 0003). The
 * architecture test (architecture.test.ts) holds every import to it; what breaks it today is listed in baseline.json
 * and may only shrink (imports past a front door and imports of another part's tables, section `table`: none may be
 * listed, decision 0003 point 20).
 *
 * - A part may use any part in a lower layer, and the parts of its own layer listed in `uses`.
 * - The business layer (decision 0002) sits between foundation and content: it uses foundation and the kernel, never content;
 *   content, content-delivery, management and entry may use it. Its parts live in `business/<name>/`.
 * - The kernel uses nothing: the rest plugs into it.
 * - Another part is entered through its front door: `index.ts`, `shared/index.ts` or `server/index.ts` in its folder.
 *   The admin's auto-imports (a part's composables, utils and components, used by name) are held to the layers too,
 *   though not to the front doors (graph.ts), and so is a `declare module` (a type-only import of what it widens).
 *   The package's export map points only at front doors, entry points and the kernel.
 *   The kernel's modules are all front doors (its API), and the entry points may reach anywhere: assembling
 *   SHADE's packages is their job.
 * - A table belongs to the part whose `*.sql.ts` declares it; another part's table is not imported (by name, through
 *   any path) outside a `*.sql.ts` (a foreign key stays allowed), apart from TABLE_GATHERERS (decision 0003, point 20.2).
 * - Runtime imports never form a cycle, apart from the ones in INTENDED_CYCLES.
 *
 * The map is the target of the October 2026 architecture review (shade-workspace: plans/architecture-review-2026-10.md); parts are
 * named as their folders are today. Change it in a pull request like any other rule.
 */

export const LAYERS = ['kernel', 'foundation', 'business', 'content', 'content-delivery', 'management', 'entry'] as const
export type Layer = (typeof LAYERS)[number]

export interface Part {
  layer: Layer
  /** Parts of the same layer it may use. */
  uses?: readonly string[]
  /** What it is for; shown when an import breaks the map. */
  role: string
}

export const PARTS: Record<string, Part> = {
  'kernel': { layer: 'kernel', role: 'the kernel: database, context, errors, permissions, jobs, vault, registries, identity' },

  'audit': { layer: 'foundation', role: 'the audit log' },
  'settings': { layer: 'foundation', uses: ['audit', 'cache', 'references', 'team'], role: 'site settings and languages' },
  'providers': { layer: 'foundation', uses: ['audit', 'team'], role: 'the provider registry: which providers (email, accounts) are set up and which plugins need them, and their settings and secrets' },
  'team': { layer: 'foundation', uses: ['audit', 'settings', 'email', 'privacy', 'retention', 'errors', 'limits', 'events'], role: 'the team: team members, roles, tokens, sign-in' },
  'email': { layer: 'foundation', uses: ['audit', 'settings', 'providers', 'privacy', 'queue', 'retention', 'limits'], role: 'sending email and its log' },
  'media': { layer: 'foundation', uses: ['audit', 'cache', 'settings', 'team', 'references', 'limits', 'events'], role: 'the media library' },
  'privacy': { layer: 'foundation', uses: ['audit'], role: 'the registry of personal data' },
  'retention': { layer: 'foundation', uses: ['audit', 'settings'], role: 'the registry of what is deleted after a period' },
  // Who uses what, answered by the parts that know (decision 0003): uses nothing but the kernel.
  'references': { layer: 'foundation', role: 'who uses what: media users, whether there is content' },
  // Usage limits per instance (decision 0004 point 15): uses nothing but the kernel; the parts that count register with it.
  'limits': { layer: 'foundation', role: 'usage limits per instance: the operator\'s limits, the counts and the check before a write' },
  // Below content: plugins ask consent with their texts, and the public site data carries the categories.
  'consent': { layer: 'foundation', uses: ['audit', 'privacy', 'retention'], role: 'consent categories, the banner configurations and receipts' },
  // Core needs it itself (decision 0018): the API, jobs, plugins and sites report to it; alerts email admins.
  'errors': { layer: 'foundation', uses: ['audit', 'settings', 'email', 'privacy', 'retention', 'limits', 'events'], role: 'the error log and security alerts' },
  // A provider behind the `kv` capability (decisions 0007 point 4, 0013): plugins' key-value storage, in Postgres.
  // Core's queues (decision 0013 point 15): jobs written with their change (the outbox) and run on the worker.
  'queue': { layer: 'foundation', uses: ['audit', 'retention', 'limits'], role: 'the queues of core: the outbox, its relay and the definitions of the queues' },
  // Background data migrations (decision 0004 point 6.1): core's and trusted plugins' work on stored data, a batch per job.
  'data-migrations': { layer: 'foundation', uses: ['audit', 'queue'], role: 'background data migrations: work on stored data done once on the worker, a batch at a time, with its progress' },
  // One event bus (decision 0014): the catalog of events, each written in its change's transaction.
  'events': { layer: 'foundation', uses: ['audit', 'limits', 'privacy', 'queue', 'retention'], role: 'the event bus: the catalog of events, emitting one in the transaction of its change, subscriptions and their delivery' },
  // Channels (decision 0013): the team's chats plugins' messages go to, drawn for each chat, on the queue.
  'channels': { layer: 'foundation', uses: ['audit', 'errors', 'privacy', 'queue', 'retention', 'webhooks'], role: 'the team\'s chats: Slack, Discord, Matrix and webhook channels, the kinds plugins send there and the delivery log' },
  // Outgoing signed webhooks (decision 0013 point 16): addresses, events from plugins, the delivery log, on the queue.
  'webhooks': { layer: 'foundation', uses: ['audit', 'errors', 'events', 'privacy', 'queue', 'retention'], role: 'outgoing signed webhooks: the addresses, the events plugins send and the delivery log' },
  // Core features' health and fault boundary (decision 0003 point 20.6) and the outside services SHADE stopped calling (decision 0018 point 13.10); the plugins' health shares its measures.
  'health': { layer: 'foundation', uses: ['audit', 'errors', 'queue', 'settings'], role: 'health: the health round of each core feature, pausing a failing optional feature, and the outside services SHADE stopped calling for a while' },
  // Realtime (decision 0002 point 9.1): updates (decision 0014 point 11, a plugin tells the pages that keep a route's answer that it changed) and sockets (decision 0014 point 15).
  'realtime': { layer: 'foundation', uses: ['errors', 'events'], role: 'realtime updates (a plugin says a route answer changed, and the pages that keep it ask again) and two-way connections with visitors' },
  // Notifications of plugins (decision 0013 point 20): at once or at a set time, by email so far.
  'notify': { layer: 'foundation', uses: ['email', 'privacy', 'providers', 'queue', 'retention'], role: 'notifications plugins send to people, at once or at a set time, through notification methods (notify)' },
  // Private files of plugins (decision 0013 point 17): in Postgres, never served.
  'files': { layer: 'foundation', uses: ['audit', 'retention', 'limits'], role: 'the private files of plugins, in Postgres, never served (files)' },
  'kv': { layer: 'foundation', uses: ['audit', 'privacy', 'retention'], role: 'the key-value storage of plugins, with atomic counters (kv)' },
  // The plugins' cache in Redis (decision 0007 point 3): cleared by the content events of entries, media and settings.
  'cache': { layer: 'foundation', role: 'the cache of plugins, in Redis, cleared when content changes (cache)' },
  // Providers and people (decision 0003 point 5): accounts beside the team.
  'accounts': { layer: 'foundation', uses: ['audit', 'settings', 'providers', 'email', 'privacy', 'retention', 'errors', 'limits'], role: 'accounts: accounts on the frontends and their user roles' },
  'contacts': { layer: 'foundation', uses: ['accounts', 'email', 'privacy'], role: 'contacts: one per email address a plugin met, with or without an account (decisions 0002 point 24)' },

  // The business layer (decision 0002): facts several product plugins must agree on, in `business/<name>/`, always on.
  'codes': { layer: 'business', uses: ['contacts'], role: 'codes and signed links: purpose-bound, expiring, kept as hashes, redeemed atomically under a use limit, and the page a link opens (decision 0002 point 21.8)' },
  'mailing-lists': { layer: 'business', uses: ['contacts'], role: 'mailing lists: the bulk mail lists of plugins with double opt-in and the proof of consent, keyed to contacts (decisions 0013 point 24, 0002 point 21.12)' },
  'money': { layer: 'business', role: 'money: the amount type and its arithmetic, browser-safe (decision 0002 point 21.2)' },
  // Fiscal records (0002 point 21.9): issued documents the law keeps, numbered by numbering, with their end date.
  'fiscal-records': { layer: 'business', uses: ['contacts', 'numbering'], role: 'fiscal records: documents the law keeps (invoices, credit invoices), numbered, immutable, kept until their end date' },
  // The lifecycle guard (0002 point 21.10): a transition table, `where status in sources`, audit and event in one transaction.
  'lifecycle': { layer: 'business', role: 'the lifecycle guard: where a status may go, written only from a source status, with its audit entry and event in the same transaction' },
  // Terms acceptance (0002 point 21.11): who accepted which version of which terms and when, and the right of withdrawal.
  'terms': { layer: 'business', uses: ['contacts'], role: 'terms acceptance: which version of which terms a person accepted and when, and the EU\'s 14-day right of withdrawal with its exceptions' },
  // Tax (0002 point 21.6): VAT categories and rates of the EU's 27, the VAT arithmetic, reverse charge and exports.
  'tax': { layer: 'business', uses: ['money', 'locations'], role: 'tax: VAT categories and rates for the EU\'s 27 with the business\'s own, the VAT in an amount, reverse charge with the optional VIES check, exports at 0%, the breakdown per rate and the One-Stop-Shop report' },
  // Numbering (0002 point 21.7): gap-free series per plugin per year, in the caller's transaction; the year in the site's time zone.
  'numbering': { layer: 'business', role: 'numbering: gap-free series per plugin per year, taken in the caller\'s transaction' },
  // Holds (0002 point 21.5): N of a plugin's resource until an expiry, or a time range of it, under a lock per resource.
  'holds': { layer: 'business', role: 'holds: N of a resource a plugin names, until an expiry, or a time range of it; confirm and release, a quota per holder, the expiry sweep and live counts' },
  // Time rules (0002 point 21.4): a plugin's named rules for when something is open, with recurrence; the site's time zone.
  'time-rules': { layer: 'business', role: 'time rules: when something is open, as weekly periods and exceptions that recur, in the site’s time zone' },
  // Locations (0002 point 21.3): the business's places and their addresses, countries, postcode checks and address formats.
  'locations': { layer: 'business', role: 'locations: the places of the business with their addresses, countries with their EU membership, postcode checks and address formats' },

  'fields': { layer: 'content', role: 'field types' },
  // Entries store json values and run the checks plugins give for them (fieldChecks; the content model).
  'entries': { layer: 'content', uses: ['fields'], role: 'the collections engine' },
  // Full-text search (decision 0008 point 12): the index of entries, kept by jobs; the entries' lists ask it through a registry (it uses the entries, never the other way).
  'search': { layer: 'content', uses: ['entries', 'fields'], role: 'full-text search: the index of entries, its upkeep and the content API search' },
  'data': { layer: 'content', uses: ['entries', 'fields', 'paths'], role: 'data sources' },
  'preview': { layer: 'content', role: 'preview links and signing and reading preview tokens' },
  'paths': { layer: 'content', uses: ['entries'], role: 'where entries live on the site: the address sources and item paths plugins give, where they were (moves)' },
  // Who else has an entry open (decision 0014 point 11): above entries, which it asks whether the reader may have it open.
  'presence': { layer: 'content', uses: ['entries'], role: 'who else has an entry open: heartbeats in the cache, and saves told to the editors that have it open' },
  // The trash (decision 0008 point 14): above entries and media, each of which keeps its own mark, restore and delete forever.
  'trash': { layer: 'content', uses: ['entries'], role: 'the Trash screen of entries and media, emptying it, and the trash period under Retention' },

  'content-delivery': { layer: 'content-delivery', role: 'delivery: the read API and its manifest part, rebuilds, frontends, previews' },

  'ai': { layer: 'management', role: 'MCP tools and AI changes' },
  // The calendars and the user roles' memberships (decision 0014)
  // of a plugin it backs up and removes.
  'plugin-manager': { layer: 'management', uses: ['accounts'], role: 'installing and switching plugins' },
  // Dashboard layouts (decision 0012 point 22): each team member's own and the instance default; checks plugin widgets' settings.
  'dashboard': { layer: 'management', uses: ['plugin-manager'], role: 'dashboard layouts: the cards each team member and the instance show, with their sizes and settings' },
  // The client's programs (decision 0006 point 2): their declarations, an admin's approval and a token each.
  'programs': { layer: 'management', role: 'the client\'s programs: their declarations, approval and tokens, the host, calls and their personal data' },

  // Scheduled, encrypted backups (decision 0007 point 9); raises the `backups` alert, so it sits above the errors part.
  'backups': { layer: 'management', role: 'backups: the scheduled, encrypted dump of the database and the local media to a bucket, its retention and its health' },
  // Exporting an instance (decision 0007 point 11): what plugins hold by default comes from the plugin manager.
  // The System status page's collector (decision 0018 point 11.8): reads the last backup, so it sits beside backups.
  'status': { layer: 'management', uses: ['backups'], role: 'the System status page: queues, failed jobs, the worker, database and storage size, the last backup and the emails of the day, from the parts that own them' },
  'instance-export': { layer: 'management', uses: ['plugin-manager'], role: 'exporting an instance: its content as one readable .tar, beside the encrypted backup' },
  // Updates (decision 0004 point 6): the preview from a release file and the history; the installed packages from the plugin manager.
  'upgrades': { layer: 'management', uses: ['audit', 'data-migrations', 'plugin-manager'], role: 'updates: the release file, the preview of an update before it and the update history' },

  'exports': { layer: 'entry', role: 'the package\'s entry points' },
  'plugin-sdk': { layer: 'entry', uses: ['exports'], role: 'the plugin SDK' },
  'sdk': { layer: 'entry', role: 'the read client for sites' }
}

/**
 * Runtime cycles that are meant to be. None in core since the Astro block renderer moved to @shadestack/astro
 * (decision 0016) and was removed (editor plan C9).
 */
export const INTENDED_CYCLES: readonly ((files: readonly string[]) => boolean)[] = []

/** Files a part opens to the others. */
export const FRONT_DOORS = ['index.ts', 'shared/index.ts', 'server/index.ts'] as const

/** Parts whose every module is a front door, and parts that may enter any other part's modules. */
export const OPEN_PARTS: readonly string[] = ['kernel']
export const ASSEMBLERS: readonly string[] = ['exports', 'plugin-sdk']

/** Files that gather every table for the plugin SDK, the apps and the tests, never for core's parts (decision 0003 point 20). */
export const TABLE_GATHERERS: readonly string[] = ['exports/tables.ts', 'exports/tables-all.ts']

/**
 * The website's parts: pages, their layout and theme, redirects and the site's deploys are the website plugin's since
 * platform plan step 7 (decision 0012; core never knows a plugin, 0011). No part of core may be named after one, nor
 * import a file of one; the architecture test refuses both (`movedParts`).
 */
export const MOVED_PARTS: readonly string[] = ['pages', 'layout', 'theme', 'redirects', 'deploys']

/**
 * Tables whose owner is not the part that declares them (decision 0003, point 20.2), by table name. The kernel declares
 * the team's two tables in `kernel/identity/identity.sql.ts` so that every part may hold a foreign key to a team member
 * without using the team part (the layers), but they are the team feature's: only its services read, write or join
 * them, and every other part asks the team (`teamMemberNames`, `teamMembersOf`, `activeAdmins`, …).
 */
export const TABLE_OWNERS: Readonly<Record<string, string>> = { teamMembers: 'team', teamRoles: 'team' }

/**
 * The two sides of the wall (AC1b, decision 0003 point 18): the team's part and the accounts' part never import each
 * other, and neither may `use` the other in the map. What both need is below them, in the kernel (`kernel/passwords.ts`
 * for the password hashing), or is put together by an entry layer: the API's controllers (the admin's list of an
 * account's roles with the names of the admins who gave them). Never accepted, never in the baseline.
 */
export const SEPARATE_PARTS: readonly (readonly [string, string])[] = [['team', 'accounts']]
