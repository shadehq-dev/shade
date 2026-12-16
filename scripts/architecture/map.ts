/*
 * The map of SHADE's core (`shade/`): the kernel, its runtime library, every part with its folder and what it is for,
 * and the entry points (decisions 0003 and 0019). Which module each part belongs to is data of its own,
 * `shade/exports/modules.ts`; what each part needs and owns is its `feature.ts`. The architecture test
 * (architecture.test.ts) holds every import to them; what breaks a rule today is listed in baseline.json and may only
 * shrink (imports past a front door and imports of another part's tables, section `table`: none may be listed,
 * decision 0003 point 20).
 *
 * - The kernel imports nothing outside the kernel: the modules plug into it (decision 0019 point 1.3).
 * - The runtime library (RUNTIME_LIBRARY), under the kernel, loads only the runtime library (decision 0019 point 1.2).
 * - Every part is in exactly one module (`shade/exports/modules.ts`), or is the kernel or an entry point.
 * - A part enters another part through its front door, `index.ts`, `shared/index.ts` or `server/index.ts`, and only one
 *   its `feature.ts` lists in `needs` (features.ts). The admin's auto-imports (a part's composables, utils and
 *   components, used by name) are held to `needs` too, though not to the front doors (graph.ts), and so is a
 *   `declare module` (a type-only import of what it widens). The package's export map points only at front doors,
 *   entry points and the kernel. The kernel's files are all front doors (its API), and the entry points may reach
 *   anywhere: assembling SHADE's packages is their job. No module imports an entry point.
 * - An always-on module needs a switched one only where ALWAYS_NEEDS_SWITCHED names the pair, with its reason.
 * - A table belongs to the part whose `*.sql.ts` declares it; another part's table is not imported (by name, through
 *   any path) outside a `*.sql.ts` (a foreign key stays allowed), apart from TABLE_GATHERERS (decision 0003, point 20.2).
 * - Runtime imports between files never form a cycle, apart from the ones in INTENDED_CYCLES. Modules may need each
 *   other both ways: they start in one order the kernel sets, never in the order of their needs.
 *
 * Parts are named as their folders are today. A ported module has a folder of its own, `shade/modules/<module>/`,
 * holding its parts as subfolders (RS9a); the part-to-module map is read from that folder, and `shade/exports/modules.ts`
 * keeps naming the parts for the test. Change the map in a pull request like any other rule.
 */

export interface Part {
  /** Where its folder is: `shade/features/<name>/`, `shade/business/<name>/`, `shade/modules/<module>/<name>/` (a ported module's part, RS9a), or `shade/<name>/`. */
  folder: 'features' | 'business' | 'modules' | 'root'
  /** What it is for; shown where the map is drawn (haunt.ts). */
  role: string
}

const feature = (role: string): Part => ({ folder: 'features', role })
const business = (role: string): Part => ({ folder: 'business', role })
const root = (role: string): Part => ({ folder: 'root', role })
const modulePart = (role: string): Part => ({ folder: 'modules', role })

/** The kernel's part name: `shade/kernel/`. */
export const KERNEL = 'kernel'

/** The package's entry points, which assemble the modules and the kernel: in no module. */
export const ENTRY_POINTS: readonly string[] = ['exports', 'module-sdk', 'sdk']

export const PARTS: Record<string, Part> = {
  'kernel': root('the kernel: database, context, errors, permissions, jobs, the event bus, the module switch and fault boundary, provider readiness, vault, registries, identity'),

  'audit': modulePart('the audit log'),
  'settings': modulePart('site settings and languages'),
  'team': modulePart('the team: team members, roles, tokens, sign-in'),
  'email': feature('sending email and its log'),
  'media': feature('the media library'),
  'privacy': feature('the registry of personal data'),
  'retention': feature('the registry of what is deleted after a period'),
  // Who uses what, answered by the parts that know (decision 0003): the registry and the references index are the kernel's
  // since RS5f (kernel/references); this part names the place in the map and owns nothing.
  'references': feature('who uses what: media users, whether there is content — the mechanism in the kernel since RS5f'),
  // Usage limits per instance (decision 0004 point 15): the counters it checks are the kernel's since RS5h
  // (kernel/counters); this part keeps the operator's limits, the snapshot counts and the check before a write, and its screens.
  'limits': feature('usage limits per instance: the operator\'s limits, the snapshot counts and the check before a write — the counters are the kernel\'s since RS5h'),
  // Modules ask consent with their texts, and the public site data carries the categories.
  'consent': feature('consent categories, the banner configurations and receipts'),
  // Core needs it itself (decision 0018): the API, jobs, modules and sites report to it; alerts email admins.
  'errors': modulePart('the error log and security alerts'),
  // Core's queues (decision 0013 point 15) are the kernel's (`kernel/queue/`); this part reports on them for an admin.
  'queue': feature('the queue report and cancelling a job for an admin, and what the queue keeps and counts, over the outbox in the kernel'),
  // Background data migrations (decision 0004 point 6.1): the runner is the kernel's (`kernel/upgrades/`); this part shows and steers them.
  'data-migrations': feature('background data migrations on Settings: the progress of each task, with Pause, Resume and Retry, and their manifest parts for plugins'),
  // Channels (decision 0013): the team's chats modules' messages go to, drawn for each chat, on the queue.
  'channels': feature('the team\'s chats: Slack, Discord, Matrix and webhook channels, the kinds plugins send there and the delivery log'),
  // Outgoing signed webhooks (decision 0013 point 16): addresses, events from modules, the delivery log, on the queue.
  'webhooks': feature('outgoing signed webhooks: the addresses, the events plugins send and the delivery log'),
  // The modules' health on the Modules page (the round itself is the kernel's fault boundary, `kernel/modules/`, decision 0003 point 20.6) and the outside services SHADE stopped calling (decision 0018 point 13.10).
  'health': feature('health: the health of each module for an admin, and the outside services SHADE stopped calling for a while'),
  // Realtime (decision 0002 point 9.1): updates (decision 0014 point 11, a module tells the pages that keep a route's answer that it changed) and sockets (decision 0014 point 15).
  'realtime': feature('realtime updates (a plugin says a route answer changed, and the pages that keep it ask again) and two-way connections with visitors'),
  // Notifications of modules (decision 0013 point 20): at once or at a set time, by email so far.
  'notify': feature('notifications plugins send to people, at once or at a set time, through notification methods (notify)'),
  // Private files of modules (decision 0013 point 17): in Postgres, never served.
  'files': feature('the private files of plugins, in Postgres, never served (files)'),
  // A provider behind the `kv` capability (decisions 0007 point 4, 0013): modules' key-value storage, in Postgres.
  'kv': feature('the key-value storage of plugins, with atomic counters (kv)'),
  // The modules' cache in Redis (decision 0007 point 3): cleared by the content events of entries, media and settings.
  'cache': feature('the cache of plugins, in Redis, cleared when content changes (cache)'),
  'accounts': feature('accounts: accounts on the frontends and their user roles'),
  'contacts': feature('contacts: one per email address a plugin met, with or without an account (decision 0002 point 24)'),

  // The business parts (decision 0002): facts several product modules must agree on, in `business/<name>/`.
  'codes': business('codes and signed links: purpose-bound, expiring, kept as hashes, redeemed atomically under a use limit, and the page a link opens (decision 0002 point 21.8)'),
  'mailing-lists': business('mailing lists: the bulk mail lists of plugins with double opt-in and the proof of consent, keyed to contacts (decisions 0013 point 24, 0002 point 21.12)'),
  'money': business('money: the amount type and its arithmetic, browser-safe (decision 0002 point 21.2)'),
  // Fiscal records (0002 point 21.9): issued documents the law keeps, numbered by numbering, with their end date.
  'fiscal-records': business('fiscal records: documents the law keeps (invoices, credit invoices), numbered, immutable, kept until their end date'),
  // The lifecycle guard (0002 point 21.10): a transition table, `where status in sources`, audit and event in one transaction.
  'lifecycle': business('the lifecycle guard: where a status may go, written only from a source status, with its audit entry and event in the same transaction'),
  // Terms acceptance (0002 point 21.11): who accepted which version of which terms and when, and the right of withdrawal.
  'terms': business('terms acceptance: which version of which terms a person accepted and when, and the EU\'s 14-day right of withdrawal with its exceptions'),
  // Tax (0002 point 21.6): VAT categories and rates of the EU's 27, the VAT arithmetic, reverse charge and exports.
  'tax': business('tax: VAT categories and rates for the EU\'s 27 with the business\'s own, the VAT in an amount, reverse charge with the optional VIES check, exports at 0%, the breakdown per rate and the One-Stop-Shop report'),
  // Numbering (0002 point 21.7): gap-free series per module per year, in the caller's transaction; the year in the site's time zone.
  'numbering': business('numbering: gap-free series per plugin per year, taken in the caller\'s transaction'),
  // Holds (0002 point 21.5): N of a module's resource until an expiry, or a time range of it, under a lock per resource.
  'holds': business('holds: N of a resource a plugin names, until an expiry, or a time range of it; confirm and release, a quota per holder, the expiry sweep and live counts'),
  // Time rules (0002 point 21.4): a module's named rules for when something is open, with recurrence; the site's time zone.
  'time-rules': business('time rules: when something is open, as weekly periods and exceptions that recur, in the site’s time zone'),
  // Locations (0002 point 21.3): the business's places and their addresses, countries, postcode checks and address formats.
  'locations': business('locations: the places of the business with their addresses, countries with their EU membership, postcode checks and address formats'),

  'fields': root('field types'),
  // Entries store json values and run the checks modules give for them (fieldChecks; the content model).
  'entries': feature('the collections engine'),
  // Full-text search (decision 0008 point 12): the index of entries, kept by jobs; the entries' lists ask it through a registry (it uses the entries, never the other way).
  'search': feature('full-text search: the index of entries, its upkeep and the content API search'),
  'data': feature('data sources'),
  'preview': feature('preview links and signing and reading preview tokens'),
  'paths': feature('where entries live on the site: the address sources and item paths plugins give, where they were (moves)'),
  // Who else has an entry open (decision 0014 point 11): it asks the entries whether the reader may have it open.
  'presence': feature('who else has an entry open: heartbeats in the cache, and saves told to the editors that have it open'),
  // The trash (decision 0008 point 14): entries and media each keep their own mark, restore and delete forever.
  'trash': feature('the Trash screen of entries and media, emptying it, and the trash period under Retention'),

  'content-delivery': feature('delivery: the read API and its manifest part, rebuilds, frontends, previews'),

  'ai': feature('MCP tools and AI changes'),
  'packages': feature('installing and switching plugins'),
  // Dashboard layouts (decision 0012 point 22): each team member's own and the instance default; checks module widgets' settings.
  'dashboard': modulePart('dashboard layouts: the cards each team member and the instance show, with their sizes and settings'),
  // The client's programs (decision 0006 point 2): their declarations, an admin's approval and a token each.
  'programs': feature('the client\'s programs: their declarations, approval and tokens, the host, calls and their personal data'),

  // Scheduled, encrypted backups (decision 0007 point 9); raises the `backups` alert.
  'backups': feature('backups: the scheduled, encrypted dump of the database and the local media to a bucket, its retention and its health'),
  // The System status page's collector (decision 0018 point 11.8): reads the last backup from backups.
  'status': feature('the System status page: queues, failed jobs, the worker, database and storage size, the last backup and the emails of the day, from the parts that own them'),
  // Exporting an instance (decision 0007 point 11): what modules hold by default comes from the module manager.
  'instance-export': feature('exporting an instance: its content as one readable .tar, beside the encrypted backup'),
  // Updates (decision 0004 point 6): the preview from a release file and the history; the installed packages from the module manager.
  'upgrades': feature('updates: the release file, the preview of an update before it and the update history'),

  'exports': root('the package\'s entry points'),
  'module-sdk': root('the plugin SDK'),
  'sdk': root('the read client for sites')
}

/**
 * The runtime library (decision 0019 point 1.2): the kernel's files every module may use for errors, logging, traces,
 * metrics, time, ids and formats. It loads nothing but itself, so any of it can run without the rest of the kernel. It
 * is a list, not a folder: a move would rewrite hundreds of imports and the module SDK's paths for no gain.
 */
export const RUNTIME_LIBRARY: readonly string[] = [
  'kernel/canonical-json.ts',
  'kernel/common.ts',
  'kernel/csv.ts',
  'kernel/errors.ts',
  'kernel/languages.ts',
  'kernel/log-context.ts',
  'kernel/log.ts',
  'kernel/metrics.ts',
  'kernel/scrub.ts',
  'kernel/spam.ts',
  'kernel/tar.ts',
  'kernel/time.ts',
  'kernel/trace.ts',
  'kernel/version.ts'
]

/**
 * Type-only imports from the runtime library into the rest of the kernel, by importing file: `log-context.ts` names the
 * `ServiceContext` it derives a context from (`withRequestId`). Erased at build time, so the library still loads alone.
 */
export const RUNTIME_LIBRARY_TYPE_IMPORTS: readonly string[] = ['kernel/log-context.ts']

/**
 * Where a file of the kernel still writes a module's action as a string (decision 0019 point 1.3: the kernel names no
 * module), by action and file: `{ action: { file: reason } }`. Each goes when the module declares what the kernel needs
 * of it. The list may only shrink, like `ALWAYS_NEEDS_SWITCHED`: an entry the code no longer has fails the test until it
 * is taken out (`scripts/architecture/permissions.ts`).
 */
export const KERNEL_NAMES_MODULE_ACTION: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  'team.roles.give': {
    'kernel/permissions.ts': 'the `roles` condition of a grant (`TEAM_ROLES_GIVE`, `givableRolesOf`), one of the condition kinds the kernel keeps (decision 0010 point 2)',
    'kernel/modules/team-roles.ts': 'the team roles of a plugin, a core part of the manifest, may give their own roles through it'
  },
  'content.read': {
    'kernel/modules/loader.ts': 'the reader of an untrusted plugin reads published content behind its `content` capability (`untrustedUses`)'
  }
}

/**
 * Where a module checks another module's action by name although none of its parts needs that module and the action is
 * no shared gate (decision 0019 point 1.3), by module: `{ module: { action: reason } }`. The list may only shrink: a
 * pair the code no longer has fails the test until it is taken out (`scripts/architecture/permissions.ts`), and the test
 * pins the pairs, so a new one is a change in review.
 */
export const MODULE_CHECKS_OTHERS_ACTION: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  channels: {
    'packages.manage': 'channels are set up for plugins on the Modules pages, by whoever manages plugins; it goes when channels declare an action of their own'
  },
  operations: {
    'packages.read': 'the module health and outside services lists sit beside the plugins health and are read by whoever reads the plugins; it goes when operations declares a health action'
  },
  webhooks: {
    'packages.manage': 'outgoing webhooks are set up on the Modules pages, by whoever manages plugins; it goes when webhooks declare an action of their own'
  }
}

/**
 * The tables left open to every owner under row-level security (`unguarded` in a part's `feature.ts`, decision 0019
 * point 8.2), by exported name, with the reason. Each costs the policy more than the 10% the restructure allows, so its
 * owner's services check owner and tenant themselves. The list may only shrink; a new entry is a change in review.
 */
export const UNGUARDED_TABLES: Readonly<Record<string, string>> = {
  searchDocuments: 'a policy evaluated on every ranked row made search more than four times slower (3 December 2026); the search service is its only door'
}

/**
 * Where an always-on module needs a switched one (decision 0019 point 3), by module: `{ from: { to: reason } }`. It is
 * safe today because a switched module stays loaded while off (only its routes and background work stop), and each
 * pair is inverted (a registration the switched module makes, or an event on the bus) when its modules are ported. The
 * list may only shrink, like the baseline: a pair the code no longer has fails the test until it is taken out, and a
 * new one is a change in review.
 */
export const ALWAYS_NEEDS_SWITCHED: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  backups: {
    files: 'backups check the plugins\' private files against their hashes before and after a restore (sampleFileHashes, readFileHashes)'
  },
  contacts: {
    accounts: 'a contact holds a foreign key to its account and is linked when the account signs in (onAccountSignIn)'
  },
  content: {
    business: 'the money field kind uses the money type and its formatting (fields/money)'
  },
  delivery: {
    business: 'frontends register the page a signed link opens (registerLinkLanding, codes)',
    consent: 'the public site data carries the consent categories (siteConsent)',
    webhooks: 'purge targets sign their requests as webhooks do (generateWebhookSecret, webhookHeaders)'
  },
  packages: {
    channels: 'the channels capability\'s parameters, and resealing its secrets when the instance key rotates',
    files: 'the files capability\'s parameters',
    kv: 'the kv capability for sandbox packages and the plugin pages\' admin values',
    notify: 'the notify capability for sandbox packages, and cancelling a removed plugin\'s notifications',
    realtime: 'the realtime capability for sandbox packages (sendRealtimeUpdate)',
    webhooks: 'the webhooks capability\'s parameters, a plugin\'s failed deliveries in its health, and resealing secrets when the instance key rotates'
  }
}

/**
 * Runtime cycles that are meant to be. None in core since the Astro block renderer moved to @shadestack/astro
 * (decision 0016) and was removed (editor plan C9).
 */
export const INTENDED_CYCLES: readonly ((files: readonly string[]) => boolean)[] = []

/** Files a part opens to the others. */
export const FRONT_DOORS = ['index.ts', 'shared/index.ts', 'server/index.ts'] as const

/** Parts whose every file is a front door, and parts that may enter any other part's files. */
export const OPEN_PARTS: readonly string[] = [KERNEL]
export const ASSEMBLERS: readonly string[] = ['exports', 'module-sdk']

/** Files that gather every table for the module SDK, the apps and the tests, never for core's parts (decision 0003 point 20). */
export const TABLE_GATHERERS: readonly string[] = ['exports/tables.ts', 'exports/tables-all.ts']

/**
 * The website's parts: pages, their layout and theme, redirects and the site's deploys are the website module's since
 * platform plan step 7 (decision 0012; core never knows a module, 0011). No part of core may be named after one, nor
 * import a file of one; the architecture test refuses both (`movedParts`).
 */
export const MOVED_PARTS: readonly string[] = ['pages', 'layout', 'theme', 'redirects', 'deploys']

/**
 * Tables whose owner is not the part that declares them (decision 0003, point 20.2), by table name. Empty since RS9b:
 * the team's two tables moved from `kernel/identity/identity.sql.ts` to the team's own `*.sql.ts` in
 * `shade/modules/team/team/server/`, so the part that declares a table owns it, and the kernel that needs a foreign key
 * to a team member imports it through the team's front door (KERNEL_TEAM_DOOR_USES names where).
 */
export const TABLE_OWNERS: Readonly<Record<string, string>> = {}

/**
 * Where the kernel imports the team's front door (`modules/team/team/server/index.ts`) although the kernel imports no
 * module (decision 0019 point 1.3), by kernel file, with the reason. Since RS9b the team's two tables live in the team,
 * so the kernel's own `*.sql.ts` files hold their foreign keys to a team member through that door; the list only
 * shrinks, and a new file is a change in review.
 */
export const KERNEL_TEAM_DOOR_USES: Readonly<Record<string, string>> = {
  'kernel/modules/module-switches.sql.ts': 'the switch row names the team member who changed it (a foreign key in a *.sql.ts is fine)',
  'kernel/providers/providers.sql.ts': 'a provider setting names the team member who changed it (a foreign key in a *.sql.ts is fine)'
}

/**
 * The team's files the kernel may import where `KERNEL_TEAM_DOOR_USES` lists the importing file: its front door, and
 * the `*.sql.ts` that declares its two tables. A foreign key needs the table itself, not the door — importing the door
 * from the kernel's `*.sql.ts` would run a cycle through the team's server code back into the kernel.
 */
export const KERNEL_TEAM_FILES: readonly string[] = ['modules/team/team/server/index.ts', 'modules/team/team/server/identity.sql.ts']

/**
 * The two sides of the wall (decision 0003 point 18): the team's part and the accounts' part never import each other,
 * and neither lists the other in its `feature.ts` needs. What both need is in the kernel (`kernel/passwords.ts` for
 * the password hashing), or is put together by the API's controllers (the admin's list of an account's roles with the
 * names of the admins who gave them). Never accepted, never in the baseline.
 */
export const SEPARATE_PARTS: readonly (readonly [string, string])[] = [['team', 'accounts']]

/**
 * Part files no file outside their part may import, by file relative to `shade/`, with the reason (decision 0019
 * point 9, RS4c). Never accepted, never in the baseline, like SEPARATE_PARTS: `modules/audit/audit/server/audit.ts` is
 * the audit module's internals — other parts enter the module through its door (`server/index.ts`), and
 * `recordAudit`/`recordAuditAlone` are the kernel's (`kernel/events/audit.ts`).
 */
export const CLOSED_PART_FILES: Readonly<Record<string, string>> = {
  'modules/audit/audit/server/audit.ts': 'the audit log is written only through the bus since RS4c: the audit module owns this file, its door is server/index.ts, and recordAudit is the kernel\'s (kernel/events/audit.ts)'
}

/**
 * The files that may use the database owner's address or its handle (decision 0007 point 9), from the repository's
 * root: the owner owns every table and skips row-level security, so only what changes the schema holds it: the
 * migrations at the start and in the console, modules' migrations, the backup before them and the restore. The
 * config reads it and drops it on the roles that may not hold it; the browser tests' servers, the load tests' API and
 * drizzle-kit migrate as it. A use is reading the owner's address (the variable read as a property, or set as a key) or the runtime's
 * handle of the owner; tests are left out. The list only shrinks: a file that no longer uses it fails the architecture test until
 * it is taken out, and a new one is a change in review.
 */
export const OWNER_USERS: readonly string[] = [
  'apps/api/src/bootstrap/backups.ts',
  'apps/api/src/bootstrap/runtime.ts',
  'apps/api/src/bootstrap/start.ts',
  'apps/api/src/config.ts',
  'apps/api/src/console/migrate.ts',
  'apps/api/src/console/restore.ts',
  'e2e/server.ts',
  'e2e/site-server.ts',
  // The load tests' seed: it migrates and seeds as the owner by design, and starts the API as a deployment does.
  'scripts/load/seed.ts',
  'shade/drizzle.config.ts'
]

/**
 * The files that reach the database's pool rather than a context's scoped handle (decision 0019 point 8.1), from the
 * repository's root: a value import of the driver, of `kernel/db/client.ts` or of `createDb` from `@shadestack/core/db`,
 * or a use of `.$client`. Each opens, checks or closes a pool before any context exists: the entry point that re-exports
 * the client, the API's start, its readiness and metrics probes, the console's commands and the process thread. The kernel
 * and tests are left out. The list only shrinks: a file that no longer reaches the pool fails the architecture test until
 * it is taken out, and a new one is a change in review.
 */
export const RAW_CLIENT_USERS: readonly string[] = [
  'apps/api/src/bootstrap/backups.ts',
  'apps/api/src/bootstrap/readiness.ts',
  'apps/api/src/bootstrap/runtime.ts',
  'apps/api/src/bootstrap/start.ts',
  'apps/api/src/console/backup-target.ts',
  'apps/api/src/console/create-admin.ts',
  'apps/api/src/console/create-member.ts',
  'apps/api/src/console/create-token.ts',
  'apps/api/src/console/doctor.ts',
  'apps/api/src/console/export.ts',
  'apps/api/src/console/import.ts',
  'apps/api/src/console/maintenance.ts',
  'apps/api/src/console/migrate.ts',
  'apps/api/src/console/module.ts',
  'apps/api/src/console/queue.ts',
  'apps/api/src/console/restore.ts',
  'apps/api/src/console/rotate-secrets.ts',
  'apps/api/src/console/schema.ts',
  'apps/api/src/console/settings.ts',
  'apps/api/src/console/status.ts',
  'apps/api/src/console/update-preview.ts',
  'apps/api/src/metrics/collectors.ts',
  'apps/api/src/threads/process-thread.ts',
  'shade/exports/db.ts'
]

/**
 * The functions the kernel and the entry points (`exports/core.ts`, `module-sdk/testing.ts`) still import from inside a
 * module, past its front door, that take a database handle first (`importer: name`), so the statements run as the caller's
 * owner, not as their module (decision 0019 point 8.1). The list only shrinks: one that is converted to take a context, or
 * imported through the front door, fails the architecture test until it is taken out, and a new one is a change in review.
 */
export const DEEP_HANDLE_IMPORTS: readonly string[] = []

/**
 * The module files (relative to `shade/`) that take a module's callback, or run a statement on a module's own table for
 * it, and so may scope a handle to the module with `installedModuleDb` or `moduleCallback` (`kernel/context.ts`): nowhere else
 * does module code run as a module.
 */
export const PLUGIN_SCOPERS: readonly string[] = [
  'business/lifecycle/server/lifecycle.ts',
  'features/entries/server/field-checks.ts',
  'features/entries/server/publish-many.ts',
  'features/entries/server/publish-checks.ts',
  'features/entries/server/save-checks.ts',
  'features/entries/server/waiting.ts',
  'features/media/server/manifest.ts',
  'features/paths/server/addresses.ts',
  'features/retention/server/manifest.ts'
]
