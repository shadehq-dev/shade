# 0007 — Postgres holds every record, Redis only work in flight: the queue, backups and exports

**Status: Accepted** (points accepted from 20 October 2026; renumbered 26 November 2026). Built, except importing an instance's export (point 11.7) and importing from WordPress (points 11.8 to 11.11), both when a client asks. How it is built: `shade/kernel/README.md` (Redis behind the ports, `doctor`), `shade/kernel/protection/README.md` (the counters), `shade/kernel/queue/README.md`, `shade/modules/cache/cache/README.md`, `shade/modules/backups/backups/README.md`, `shade/features/instance-export/README.md`, `shade/modules/team/team/README.md` (the one way a copy leaves) and `shade/modules/packages/packages/README.md` (rotating `APP_SECRET`). Amended by [0019](0019-kernel-modules-and-flavours.md) (accepted 2 December 2026, to be built): points 2, 3 and 5; the body changes with the batch that builds each. Changes: [history](history/0007.md).

## Context
Postgres has been SHADE's only database. Old 0043 point 7 closed the roadmap item "other databases": splitting plugin
data into other databases would lose the transactions, foreign keys, privacy and retention queries and the single backup
that span core and plugins. Before this record, the processes of one instance shared state through Postgres alone, by
polling every few seconds, schedules took advisory locks and rate limits were counters in a Postgres table. Polling is
slow to react and works when nothing changed, and the capabilities planned for plugins (processes, a queue with
retries, live updates; [0013](0013-capabilities-shade-gives-plugins.md)) need leases, queues and messages between
containers that Postgres does poorly. Dimitri chose (20 October 2026) to require Redis on every instance, "in case any
plugin wants to use them". Old 0043 point 7 stands; its idea of a SQLite file per sandboxed plugin is dropped. The
names (schedules, processes, kv, ports and drivers, user role memberships, container role) are the glossary's
([0003](0003-the-code-and-the-api.md) point 18 lists the renames).

Later work, backups and exports came after. SHADE did later work in five ways, each with its own loop and backoff. It
took no backups itself: the operator kept the database, `APP_SECRET` and the media, and a backup nobody has restored is
a hope; a hosted instance's admins could get no copy of their own. A client who leaves gets "a dump of their database"
([0001](0001-what-shade-is.md) point 7), but an encrypted backup only SHADE can read lets no other system read their
content. Most clients come from WordPress. And a changed `APP_SECRET` made every stored secret unreadable, so a leaked
one could not be replaced.

## What it decides
1. **Postgres is the only database of record.** Anything that must survive, be backed up, be exported or be erased lives
   there: content, accounts, settings, the audit and error logs, plugins' tables and kv, the queue's outbox and finished
   jobs, webhook delivery logs, processes' status, memberships, idempotency keys. One backup holds an instance's records,
   and privacy's find, export and erase and retention's purge are queries on one database ([0017](0017-privacy-and-the-european-market.md)).
2. **Redis is required on every instance**, as part of it ([0004](0004-an-instance.md)), so no part needs a fallback:
   the API refuses to start when it is missing, has no password or does not answer. Only on the instance's own
   network, with a password. The server shipped is
   Valkey (BSD-licensed), with no eviction and no persistence; any server that speaks the protocol works, and "Redis"
   stays the role's name in code, settings and docs.
3. **Redis is always behind SHADE's own ports.** The kernel declares them as interfaces; foundation's providers use them;
   the Redis client and its drivers live only in the API app, with memory ports and one contract for tests. Core and
   plugins never import a Redis client (a lint rule holds it). Every port is built and on every request's context:
   - **Leases**: the single-runner lock of schedules, singleton processes and work run one at a time per instance (a
     backup, a download, an export). A lease has an owner and an expiry, is renewed while the work runs and checked
     before its transaction commits; a lost lease aborts and rolls back the run. Each due time of a schedule is taken
     once across workers, on the worker container role.
   - **Queue**: jobs in flight, with retries (point 8). A job is written in Postgres with its change and sent to Redis
     once due; a job Redis lost is sent again; a job out of tries is recorded in Postgres where it belongs, never in Redis.
   - **Messages between containers**: every change other containers must see (the plugin switch, roles, the Site URL,
     the sandbox, restarts, features, maintenance, breakers, the queue's wake-up) is announced after it commits, without
     waiting (a message that cannot be sent never fails or slows the change), and each container re-reads Postgres when told, when Redis comes back, and every 60 seconds, so a lost
     message delays a change by at most a minute. The untrusted plugins' switch is compared every 5 seconds
     ([0011](0011-trusted-and-untrusted-plugins.md) point 7). A message says only "re-read"; Postgres stays the truth.
     Live updates to visitors fan out through it too.
   - **Counters**: every rate limit, per address (IPv6 by /64), account, user or token, each attempt counted atomically
     so a burst never passes, as a sliding window over two clock-aligned windows; the client is a keyed hash, never the
     value. A refusal answers 429 and is audited. **Fails closed**: while Redis does not answer, a limited request gets
     503 and the error log records it, never let through uncounted (sign-in, the user API, plugins' routes, the
     approval step and the sandbox bridge alike), and fails at once once the connection is known down.
   - **Cache**: values that can be rebuilt, always with an expiry (the worker's heartbeat, tickets, schedules' last runs).
     **The plugins' cache**, for trusted plugins with the `cache` capability ([0011](0011-trusted-and-untrusted-plugins.md)
     point 11): keys and tags scoped to the plugin core made the context for, never one it names; every value expires (an hour by default,
     a day at most), with quotas of size and count per plugin, the oldest written dropped past them. Values are tagged
     with the content they depend on, and core clears the tags on every content event after the commit
     ([0014](0014-one-event-bus-and-realtime.md)). A tag is a version, not a list of keys: one write clears it for every
     container, cheaper than tag-to-key sets. Redis down is a miss, never an error; a content clear lost meanwhile is
     owed and made good by moving a content epoch on once Redis answers. Untrusted plugins have no cache yet (kv with an
     expiry), since their bridge fails closed while Redis is down.
   - **Breakers**: outside services' circuit breakers, shared by every container ([0018](0018-errors-alerts-and-security-testing.md) point 13).
4. **kv is stored in Postgres.** A plugin's kv keys are records: durable, in the backup, found, exported and erased with
   the plugin's data; untrusted plugins' too. Counters are one atomic statement; expired keys read as missing at once and
   a core schedule deletes them. Redis may speed up kv only when a plugin needs it, holding nothing it cannot rebuild.
5. **Redis holds nothing that cannot be rebuilt.** Losing it loses work in flight and counters, never a record:
   - leases expire and the next runner takes over; every schedule and job is idempotent;
   - queues are fed again from outbox rows not marked done;
   - missed messages are caught by the slow re-read;
   - caches are rebuilt on the next read;
   - rate-limit counters start again from zero (see *Threat model*).
6. **Migration was gradual**, one pull request per move, behaviour unchanged for callers: advisory locks to leases on
   the worker, polling to messages, Postgres rate limits to counters. Switching plugins keeps its Postgres advisory lock:
   it guards a transaction on records, not work in flight, so a plugin and its requirement cannot be switched off together.
7. **A plugin needing data outside Postgres gets a data source**, never a second database ([0008](0008-content.md)).
8. **Later work on one queue.** Work that runs once, later or again goes on the queue; timed work that repeats stays a
   schedule. A job waits in Postgres until due and only then moves to Redis, so a reminder days ahead is a row and a
   Redis restart loses nothing. Finished jobs keep how they ended without their data, for 7 days by default. A job that
   gave up is in the error log and on its owner's health card ([0013](0013-capabilities-shade-gives-plugins.md) point 19);
   core's own show on the Errors screen.
   1. **One queue**: a job may wait for a time and hold a key, one waiting job per key (a moved appointment replaces its
      reminder), and can be called off. One backoff, with a cap and jitter, is shared by the queue, processes and webhooks.
   2. **Email goes on the queue**: five more tries after the first, from a minute doubling to an hour, sent only while
      its log entry still waits. The log keeps what was sent and how it went, no message and no retry state.
   3. **Notifications at a set time are jobs** with their time and key: moving one moves the job, calling it off takes
      it back. No poller; a notification still shows on the plugin's records.
   4. **Plugins get jobs** with the `queue` capability, trusted plugins only: their own declared job kinds, with retries
      and an optional timeout, each run on the worker as the plugin's own actor, counted on its health card, and waiting
      while the plugin is off.
   5. **Schedules stay schedules**, on their leases; a schedule may enqueue jobs.
9. **Backups with a tested restore.** A core feature; the engine reads no environment and starts no process. A backup
   holds SHADE's own data, the database and the local media. A client's service run by shade-programs keeps its data in
   volumes the operator's volume backups cover; its personal data is covered by the erasures an admin redoes after a
   restore ([0006](0006-programs-and-shade-desk.md) point 2.8).
   1. **Off until the operator gives a target**, an S3 bucket, with its keys: once with a console command into the
      instance's backup volume, so the public container never holds them ([0004](0004-an-instance.md) point 17), or
      in the environment, which wins. Then the worker takes one daily (03:00 by default, in the
      site's time zone) as the system actor ([0010](0010-permissions.md) point 16), once per instance on a lease; missed
      times make one backup. An admin changes the schedule and how many are kept, audited; the environment gives the
      defaults. An incomplete or invalid setting is refused at start.
   2. **What one backup holds**: the database dump (private files, kv and plugins' tables with it), the local media or,
      with S3 media, the list of their keys, and a manifest written last, so a folder without one is unfinished. The
      manifest holds the versions, migrations, row counts and each part's size and hash, so damage is found before
      anything is decrypted. All of it is read in one snapshot while the instance works; the dump streams to the bucket,
      never held whole, and a failed dump is never stored as good. With S3 media the bucket is the client's own.
      `APP_SECRET` and the environment are never in it.
   3. **Encrypted before it leaves**: AES-256-GCM in authenticated frames under a key per part, so a changed, moved,
      repeated or missing frame fails. The backup key is its own, not `APP_SECRET`, so one leaked secret opens only one.
      When not set, it is generated on the instance's first start and kept in its volume ([0004](0004-an-instance.md)
      point 17); a key without a backup target is then normal, not an error. The owner keeps a copy apart from the
      server, with `APP_SECRET` (point 12): no backup opens without the key, and its sealed values not without
      `APP_SECRET`.
   4. **Retention**: after a good backup, the newest of each of the last 7 days, 4 weeks and 6 months stay; unfinished
      folders a day old go. A failed run deletes nothing. The bucket's object lock is advised.
   5. **One before every migration**, on the admin container when the image carries migrations the database lacks (core's
      or a plugin's with some applied), one per start, with no row or audit entry of its own (those tables may be about to
      migrate). If it fails, start-up throws and the migrations don't run, unless the operator turns this off.
   6. **A restore command**, on the server with the API stopped. It checks every part and frame before anything changes;
      refuses a database that isn't empty, or with `--replace` refuses while a worker is alive and asks for the
      instance's address typed back. It then compares the result with the manifest and lists the erasures recorded after
      the backup for an admin to redo: a restore must not bring back a person who asked to be forgotten. Every restore
      leaves maintenance mode on ([0004](0004-an-instance.md) point 14.5), so the instance starts closed until an admin
      has redone the erasures and opens it. It reads a download too (point 10.7).
   7. **A restore rehearsal every week** into a scratch database the operator provides, verified (migrations, rows, media
      keys, sampled private files) and emptied whatever the outcome. It may not be the instance's own database, and one
      that holds anything is refused and left as it was. Nothing in it is served.
   8. **Shown in health and alerted.** Each backup and rehearsal is recorded, audited and measured; the Backups card shows
      them. The `backups` alert ([0018](0018-errors-alerts-and-security-testing.md) point 7) fires when no good backup is
      younger than 26 hours (a schedule with longer gaps between runs, such as weekly, waits for the gap and two hours more), and for a failed rehearsal. A failed backup is tried again an hour later, not at the next scheduled time. **Back up now**, with settings rights and audited, queues a backup under the scheduled
      run's lease, refused without a target or while one runs or is asked for.
   9. **The operator's own backups stay supported**: the built-in one is a second line, or the only one. A client leaving
      can be handed the latest backup that opens, still encrypted and checked; the keys go over apart from it, printed only
      when asked. Admins can also download any good backup (point 10); the operator still hands over the key.

   The image carries PostgreSQL's own client tools matched to the template's Postgres. SHADE uses three database
   roles, none a superuser and none able to create databases or roles; the bootstrap superuser only makes them, with
   the database, once:
   - **the owner** (`shade` in the templates) owns the database and every table and alone changes the schema: core's
     and the plugins' migrations, the backup before them and the restore. Its address is held only where those run:
     the admin container role (and `all`) and the console;
   - **the running role** (`shade_app`) runs every request, job and process. It owns nothing and does not bypass
     row-level security, so row-level security applies to it; it reads and writes the rows of every table, a new
     migration's or a plugin's too, through the owner's default privileges, and changes no table. SHADE refuses to start
     as a role that is a superuser, bypasses row-level security, or owns a table, a schema or the database, or as a
     member of a role that does (it could act as that role), and `doctor` says the same;
   - **the backup role** (`shade_backup`) bypasses row-level security and writes nothing: the worker's `pg_dump` and
     the backup's snapshot read every row as it.

   The public container role holds neither the owner's nor the backup role's address, whatever its host gives it.
   The backup role's password is kept apart from the backup key, so Postgres never sees the key. The admin container
   role holds the backup key but not the backup role's password; where one container holds every role's address (the
   small profile's `all`), it holds the backup role's too. That is acceptable while the owner's address is there as
   well: the owner already reaches every row, as the table's owner skips row-level security. It is to be looked at again
   if tables are given `FORCE ROW LEVEL SECURITY`, which binds the owner but not a role that bypasses row-level security.
   The running role may still write drizzle's migration history; taking that away (a REVOKE on the history tables after
   each migration run) belongs with the step that makes row-level security's policies, which runs as the owner.
10. **Downloading a backup from the admin, on the one way a copy of the instance's data leaves it.** The backup key stays
    out of the admin, always, so a stolen admin session cannot open a backup. Every copy an admin takes (the backup, the
    instance export of point 11, the audit log export of [0018](0018-errors-alerts-and-security-testing.md) point 12) is
    one kind of one way out, written once: items 2, 5 and 6 below hold for every kind, through one route set and one
    dialog. The kinds keep their own files and actions; a kind may allow more copies a day (the audit log's ten) and
    show what the copy holds while the browser saves it.
    1. **A Download action per good backup** in the bucket, for the admin role only, never a custom role, a plugin, a
       token or MCP; session only.
    2. **Sign in again first**, with the password and a second factor ([0010](0010-permissions.md)), after the kind's action is checked: a five-minute ticket
       bound to the admin, the session, the kind and what to take, used once; 5 tries in 15 minutes per admin.
    3. **The backup as it is, still encrypted**: one uncompressed `.tar`, streamed from the bucket by the API with each
       part checked on the way, so nothing incomplete looks finished. The bucket's keys never leave the server.
    4. **The key is not in the admin**: in no answer and on no screen; whoever runs the server hands it over (point 9.9).
    5. **Seen by every admin**: audited before the first byte, with the IP as a keyed hash ([0018](0018-errors-alerts-and-security-testing.md)
       point 12), and emailed to every active admin, so a copy nobody expected is noticed the same day. Refused until
       email is set up.
    6. **Limits**: one copy of each kind at a time per instance (a lease, given back when the stream ends, fails or the
       browser stops reading), five of each a day, counted at the start; one that stops part way counts.
    7. **Restoring a download happens on the server**, with the restore command (point 9.6), needing the backup key and no
       bucket, so a client who leaves restores on a server of their own, even a backup retention has since removed. A file that is no tar, cut short or holding more
       than one backup is refused before the database is touched.
11. **Exporting an instance, and importing from WordPress.** The export (points 11.1 to 11.6) is built: it makes
    [0001](0001-what-shade-is.md) point 7 true without SHADE. Importing an export (point 11.7) waits until moving between
    hosts needs more than a restore. Part 2 waits for a survey of actual clients' WordPress sites, which likely run more
    than plain WordPress: a page builder (whose pages the REST API gives only as rendered HTML), ACF fields and custom
    post types (in the REST API only when each is set to), WooCommerce (whose products are the commerce plugin's), SEO
    plugins and WPML or Polylang. Points 11.8 to 11.11 are rewritten around what it finds before Part 2 is built.

    *Part 1: exporting an instance*
    1. **A readable export beside the backup, not instead of it**: one `.tar`, streamed. It brings content to another
       system; the backup brings the instance back.
    2. **Its layout**: JSON a person can read, NDJSON where there can be many rows, a `README.md` first and a manifest
       with every file's hash last. Collections with their schema, entries with their published data, other languages as
       stored and the draft when it differs; media originals; the team and accounts; settings without secrets; each
       plugin's part. Current versions only. One read-only snapshot holds it, and every file is measured, then written
       and checked against the measure, so nothing is held whole.
    3. **What is left out, by an allow-list per kind**, kept by the part that owns each table, so a new column is out
       until someone adds it: every hash, session, credential, token and secret, the environment, Redis, the audit and
       error logs, entry history and media variants. Private files come only through their plugin's part.
    4. **Plugins: a manifest part `export`.** Without it a plugin gets its settings without secrets, its own tables and
       what core keeps for it. A trusted plugin may write its own files instead, as itself, in the snapshot, the same both
       times, inside its folder only. An untrusted plugin with the part is refused at load; untrusted plugins always get
       the default. (to be built) Its other half, `import(ctx, read)`, comes with
       point 11.7.
    5. **Who**: the admin role only, never a custom role or a token; the export is the kind `instance` of point 10, with
       signing in again, one at a time and five a day.
    6. **Seen by every admin**: audited before the first byte with its counts, and emailed to every admin. The screen and
       the email say plainly that the file is not encrypted and holds personal data. Refused until email is set up.
    7. **An import of the same format, on the server.** (to be built) A console command, into an empty instance with the
       same plugins: hashes checked first, ids kept, fields compared with the schema files (a mismatch stops before
       anything is written), media through the media service. Team members and accounts come back without passwords and get a link to set one; the erasures made after
       the export are listed, if it can read them. (when a client asks) An import by upload in the admin.

    *Part 2: importing from WordPress*
    8. **An official trusted plugin, `wordpress-import`.** (to be built) In its own repository; not core
       ([0011](0011-trusted-and-untrusted-plugins.md) point 3) and not inside the website plugin (most instances never
       need it, and it is uninstalled after the move). It builds trees with the website plugin's SDK.
    9. **WordPress's REST API first.** (to be built) JSON, so no new dependency. Published pages, posts, media,
       categories, tags and authors come from its public endpoints; drafts and menus need an application password, kept
       as a secret setting (sealed, sent only to the site's origin over https) and revoked after the move. The site's
       address is a setting, and only URLs on its origin are fetched, through `pluginFetch`, with a per-call size limit up
       to the media upload limit for trusted plugins ([0011](0011-trusted-and-untrusted-plugins.md) point 13); other
       hosts are listed. WordPress's export file (WXR) comes later, for sites without the REST API, once an XML parser is
       approved.
    10. **What goes where.** (to be built) Always as drafts, so the accessibility check ([0015](0015-pages-are-typed-data.md))
        runs.
        - pages → `website-pages`: the HTML parsed into element and text nodes in the default language with the tree
          builders and saved like any page, so the website plugin's tree check and `validateTree`
          ([0015](0015-pages-are-typed-data.md) point 5) decide. Never an `embed` node;
        - posts → `website-posts`: the HTML into rich text (headings, lists, links, quotes, code), the featured image,
          excerpt and date kept; attachments through `uploadMedia`, with their alt text, referenced by media id;
        - the primary menu → `website-navigation` (deeper levels flattened, extras listed);
        - each old permalink that changes → a 301 redirect through a new server entry of the website plugin
          (`addRedirect`), not its table ([website:0001](https://github.com/shadehq-dev/shade-plugin-website/blob/main/docs/decisions/0001-website-editing-is-an-official-plugin.md) point 20);
        - categories, tags and authors once the website plugin has a categories collection, tags and an author field;
          until then listed, their archives redirected to the posts' page. WordPress users never become team members or
          accounts; the default language only, translations listed.

        Shortcodes, unknown blocks and anything the checks refuse become plain text or are dropped, and are listed.
    11. **A dry run, then batches.** (to be built) A report first (counts, what is dropped, URLs on other hosts), then
        jobs of 25 items as the team member who started it (`forPlugin`), so their collection rights apply. A table maps
        WordPress ids to entries, so a second run updates. Action `wordpress-import.run`, admin only by default, audited
        per run.

    *Part 3: a content export, without people* (14 November 2026, for Shade Desk's pull)
    12. **The content and settings, from the console, and back.** A developer's machine needs a client's content and
        settings, never its people, and Shade Desk reaches an instance through console commands, never a route of its own.
        - The console writes the same format from the same allow-lists, scoped to content: collections, media, settings
          and each plugin's settings without secrets. Never the team, accounts, plugins' tables, kv, private files or
          any secret.
        - The console only, with the export's action; whoever runs it has the server's environment already, so no second
          sign-in and no email; audited with its scope and counts. It refuses while a plugin cannot be loaded or is on but not installed (its
          collections would be missing).
        - Its import loads a content export into an empty instance with the same plugins: the admin role only, never a
          custom role, a token, a plugin or MCP; console only. Nothing is written until the whole file checks out (every
          file against the manifest, no file it does not list, the plugins installed, each collection's fields equal to
          its schema file, no media without an original); then one transaction through each owner's services
          (every media upload check, each provider's and plugin's settings service); a setting its service refuses is
          named. Entries keep their ids, status and times; audited as a whole; plugins are not switched on. Point 11.7 for an instance's
          export stays to be built.
12. **Rotating `APP_SECRET`.** (built 14 November 2026) An operator replaces it without losing what was sealed with it:
    the new one in `APP_SECRET`, the old one in `APP_SECRET_PREVIOUS`, a restart, `rotate-secrets`, then the old one removed.
    1. **Keys.** Previous secrets only open and verify. Each sealed value names its key by an id that reveals nothing of
       it, so the vault opens it with that key; values sealed before key ids are tried against the keys in order, which
       GCM makes safe.
    2. **What depends on `APP_SECRET`, and what a rotation does to each:**
       - core's sealed values (plugins' and providers' secrets, webhook signing secrets, the objections' key,
         [0013](0013-capabilities-shade-gives-plugins.md) point 24.6) and plugins' OAuth2 tokens
         ([0002](0002-what-belongs-in-core.md) point 9.9) open with the previous key until sealed again; receivers notice nothing;
       - trusted plugins' own sealed values: the same, through their hook (point 12.4);
       - the team's two-factor secrets: versioned, so codes keep working during the rotation;
       - sessions: **everyone signs in again once**, the simpler way than replacing Better Auth's cookies;
       - accounts' confirmation links sent in the last hour stop working; preview tokens and keyed hashes in sent links
         still check with the previous key; stored IP and visitor hashes are one-way and stay as they are;
       - rate-limit counters start over once;
       - not affected: tokens and tickets (unkeyed hashes) and backups (their own key, point 9.3). A backup from before
         the change is restored with the old secret as previous, so it is kept apart, as `APP_SECRET` is, as long as
         such backups are (point 9.4); a plugin's uninstall backup ([0011](0011-trusted-and-untrusted-plugins.md) point 8)
         likewise.
    3. **`rotate-secrets`** seals core's stores again in batches, writing a row only if unchanged, then runs each trusted
       plugin's hook, on or off. A value no key opens is left and counted; a plugin that throws is reported. Idempotent,
       as the system, audited, while the instance serves; its exit code says whether something is left.
    4. **Plugins re-seal through a hook**, `onSecretsRotated`: core never knows a plugin's tables
       ([0011](0011-trusted-and-untrusted-plugins.md) point 3), and without it the old key could never go.
    5. **Status**, for those who may read errors: how many previous secrets are set, what of core's is left, and whether `rotate-secrets` finished with
       the current key; Settings warns while a previous secret is set.
    6. **No background job**: the values are few, and the console command is enough.
13. **`doctor`: one report from the console.** (built 15 November 2026) An operator, or Shade Desk, checks what an instance
    needs, in each container whose environment they want checked. It only reads; nothing is written, and it adds no
    setting or table. Its checks (the settings, the passwords in URLs, Redis, sealed values opening, the backup key) each
    say ok, warning or failed with the reason; a failed check fails the command. No secret value is ever printed.

## Rejected alternatives
- **Redis optional**: every user of it would need a Postgres fallback, tested both ways; requiring it costs one small container.
- **Redis 8 as the server** (Dimitri, 22 October 2026): AGPLv3, RSALv2 or SSPL would hand every client a licence
  question. Valkey is BSD-licensed and runs the same commands and Lua, so drivers and ports do not change.
- **Redis as a store of record**: not in the backup, export or erase; persistence varies by host; a record split between
  two stores loses transactions and foreign keys. So kv lives in Postgres too.
- **A second database per plugin**, or a SQLite file per untrusted plugin: loses joins, transactions, privacy and
  retention across plugins, and the single backup.
- **Postgres-only messaging with LISTEN/NOTIFY**: an extra connection per process, notifications lost while
  disconnected, payloads capped at 8,000 bytes, and no leases, queues or counters; with Redis required, one mechanism.
- **Rate limits that fail open while Redis is down** (23 October 2026): an outage, or an attacker causing one, would mean
  unlimited password guessing ([0009](0009-signing-in.md) point 7); a fallback count is point 2's fallback by another
  name. Unlimited routes (the content API, reading) keep working.
- **Keeping the polling**: seconds of delay after every switch, and work in every process when nothing changed.
- **A Redis client in core or the kernel**: core would depend on one store's client; ports let tests and drivers swap it.
- **A raw Redis capability for trusted plugins, now**: a plugin could read another's queue or flush the counters, outside
  the backup and privacy's reach; it could come later with a key prefix per plugin.
- **Keeping each loop of later work, sharing only the backoff** (point 8): every new kind would still bring its own poller.
- **An outside job runner** (point 8): against [0004](0004-an-instance.md)'s one image.
- **Only documenting backups** (point 9): nothing says when they stopped or whether one restores.
- **Backups to the same server's disk** (point 9): a lost server loses them too.
- **Encrypting backups with `APP_SECRET`** (point 9): one leaked value would open the backups and every stored secret.
- **Backing up Redis** (point 9): nothing in it needs it (point 5); stale leases and counters would do harm.
- **Point-in-time recovery** (point 9): needs Postgres configured for it, which a hosted one may not allow; later, for a
  client who needs it.
- **Copying S3 media into the backup** (point 9): doubles the storage; the bucket's versioning keeps them.
- **Debian's own Postgres client** (point 9): too old for a newer server, which `pg_dump` refuses.
- **Copying a client service's volumes into the backup** (point 9): the operator's volume backups cover them.
- **A short-lived signed link to the bucket** (point 10): it ends up in histories and proxies' logs, needs the bucket
  reachable from the client's network, and cannot check the parts on the way.
- **Decrypting on the server** (point 10): any admin session, stolen or leaving on bad terms, becomes a clear copy of
  everyone's personal data.
- **Showing the backup key in the admin, after signing in again** (point 10): the same exposure one step later.
- **Only the latest backup to download** (point 10): the one a client wants is often from before a mistake.
- **Restoring an uploaded backup in the admin** (point 10): a restore empties the database with the API stopped; a button
  would stop the instance from inside, could not report a half-done restore, is the most destructive action a stolen
  session could reach, has no key, and a gigabytes upload times out.
- **The backup as the only way out** (point 11): it needs SHADE and the key; a client's next system has neither.
- **One JSON file, or CSV everywhere** (point 11): one file cannot stream; CSV cannot hold rich text, trees, languages or
  repeaters. CSV stays for the forms plugin's submissions.
- **Exporting every table as it is** (point 11): it would carry hashes and secrets, and a new column would leak by default.
- **The audit log and entry history in the export** (point 11): the backup holds them; the export is current content.
- **A `.zip` export** (point 11): one format for SHADE's own files is enough, and a `.tar` opens on Windows and macOS.
  Not for want of a library: SHADE writes its own zip code for the website plugin's site templates
  ([website:0004](https://github.com/shadehq-dev/shade-plugin-website/blob/main/docs/decisions/0004-site-templates.md), proposed).
- **An import by upload in the admin, now** (point 11.7): uploads of gigabytes time out, and filling an instance is not
  for a stolen session.
- **The WordPress importer in core** (point 11.8): core would name the website plugin's collections
  ([0011](0011-trusted-and-untrusted-plugins.md) point 3).
- **WordPress HTML as an `embed` or as HTML in rich text** (point 11.10): it brings scripts, styles and broken markup
  past every check; parsing into nodes keeps the gate in one place.
- **The WXR file first** (point 11.9): it needs an XML parser, a new dependency, and parsing XML safely is a risk of its own.
- **Trying every key for every value** (point 12.1): a key id says which key sealed it, so the status counts what is
  left without opening anything.
- **Keeping sessions through a rotation** (point 12.2): Better Auth verifies its cookies with one secret; we would have to
  handle them ourselves, for a step taken rarely.
- **A manifest part listing a plugin's sealed columns** (point 12.4): core would read and write a plugin's tables by
  name, for columns of any shape; the hook keeps that in the plugin.

## Threat model
| Threat | Defence | Proven by |
| --- | --- | --- |
| A burst of sign-in attempts passing a limit at once | Each attempt counted in one atomic step on Redis (a Lua script: INCR, then PEXPIRE) | `apps/api/test/http/middleware/protection.auth-limits.test.ts` (on Valkey): "holds under a burst of attempts at once: each one is counted in one statement (unlike GHSA-44jh-23m7-hpcf)"; `shade/test/kernel/protection/protection.test.ts`: "never lets concurrent requests past the limit"; `shade/kernel/coordination/contract.ts` (memory ports and Redis): "counts every hit of a burst once, in a fixed window" |
| A limit given a budget per container, so several containers multiply it | Every limit counts on the instance's Redis, the sandbox bridge's call limit too | `apps/api/test/http/middleware/protection.rate-limits.test.ts`: "still limits $name to $limit, counted across two containers" (`user.account.confirm`, `user.auth.read`, `user.data`, `forms.submit`, `errors.report`, `payments.webhook`), "still limits a plugin route to what it declares, trusted or untrusted, across two containers", "counts a token's budget once across containers (MCP's `token` key)"; `apps/api/test/sandbox/bridge.test.ts`: "limits an untrusted plugin to 600 calls a minute across containers, on one Valkey"; `apps/api/test/routes/user.test.ts`: "limits visitor sign-ins per IP in Redis, shared by every container" |
| A client sending a full budget at the end of one window and again at the start of the next | A sliding window estimated from the previous window and this one, each window's counter kept for two windows | `shade/test/kernel/protection/protection.test.ts`: "allows no double burst at the edge of a window: the previous window still counts, fading out", "keeps each window two windows long on the counters, so the previous one is still there to weigh" |
| Guessing passwords around the limits from many addresses | Per-account limits beside per-address ones; IPv6 by /64; mapped addresses as IPv4 | `protection.auth-limits.test.ts`: "limits signing in to 20 a quarter hour for one address, from 21 networks; other accounts still get in", "is limited per IPv6 /64: a fresh address in the same network gets no new budget", "counts an IPv4-mapped IPv6 address as its IPv4 address"; `apps/api/test/http/middleware/protection.test.ts`: "limits one account however many addresses ask for it" |
| A counter reset by a Redis restart letting a burst through | Counters reset only with Redis; the per-account limits and the window still hold; while Redis is down every limited request is refused with 503, never let through uncounted, and the 503s go to the error log (the lost connection to the console, `[redis]`, once a minute) | `protection.rate-limits.test.ts`: "refuses signing in with 503 before Better Auth sees it, for the team and for users, recorded in the error log", "refuses every other limited route with 503 too, quickly once the connection is known to be down"; `shade/test/kernel/protection/protection.test.ts`: "refuses as UNAVAILABLE, counting nothing, without the counters or while they fail (fails closed)"; `bridge.test.ts`: "refuses every call with 503 while the counters do not answer: never an uncounted call"; `shade/test/modules/packages/packages/server/approvals.test.ts`: "refuses signing in again as UNAVAILABLE while its attempts cannot be counted, before the password is checked" |
| A forged message between containers (a fake "plugin switched" or "restart") | Redis only on the instance's network, with a password; a message only says "re-read", and the process reads the truth from Postgres | `shade/kernel/coordination/contract.ts`: "carries only kind and version: a message says re-read, never the truth"; `test/scripts/deploy-template.test.ts`: "runs Redis with a password, refusing writes when full instead of evicting, and keeping nothing on disk (decision 0007)"; `apps/api/test/bootstrap/restart.test.ts`: "changes nothing for a forged message: the row is the request" |
| A lost message (Redis down while a change is announced) leaving a container on the old plugin switch, roles or Site URL | Postgres holds the change; every container re-reads every 60 seconds, the untrusted plugins' switch every 5 seconds, and everything at once when Redis comes back | `shade/test/kernel/coordination/follow.test.ts`: "catches a lost message with the safety re-read after 60 seconds", "re-reads at once after a reconnect, for the messages it may have missed"; `apps/api/test/bootstrap/runtime.messages.test.ts`: "catches a change whose message was lost, within 60 seconds", "catches a lost message about an untrusted plugin's stop within 5 seconds, while the rest waits for 60", "re-reads at once when Redis comes back, for what it missed meanwhile" |
| A lease lost mid-run, so a schedule runs twice | Schedules and queued jobs are idempotent; a lease is renewed while the work runs and checked before it commits; a full Redis refuses writes (`noeviction`) instead of evicting a lease | `shade/kernel/coordination/contract.ts`: "aborts lost when a renewal fails", "raises the fencing token on every new holder", "marks a due time once across holders, until it expires"; `shade/test/kernel/schedules/scheduler.test.ts`: "runs a schedule once per due time across workers", "skips a tick while the previous run goes on", "aborts a run whose lease is lost, and rolls its transaction back" |
| Work lost when Redis is lost | Queues are re-fed from Postgres outbox rows not marked done; a job out of tries is recorded in Postgres where it belongs | `shade/test/kernel/queue/queue.test.ts`: "sends each job to the queue once while it is in flight, again after an hour, and forgets it once done"; `shade/test/features/forms/server/deliveries.test.ts`: "tries a failing delivery again by itself, and calls it failed only after its last try" |
| A plugin reaching Redis directly (reading another plugin's queue, flushing counters) | No Redis client in the SDK or core; the client only in `apps/api`; a lint rule; untrusted plugins have no network access to it; Redis only on the instance's network, with a password | `test/scripts/redis-imports.test.ts`: "refuses ioredis in shade/module-sdk/server.ts", "allows it in the API's Redis driver"; `test/scripts/deploy-template.test.ts`: "publishes no port, the database's least of all" |
| Records kept only in Redis, so a backup or an erase misses them | Everything that must survive is in Postgres (point 1), kv included (point 4); review of each provider against it | Review; for kv: `shade/test/modules/kv/kv/server/kv.test.ts`: "exports and erases a user's keys with the user account", "backs up a trusted plugin's keys when it is uninstalled, then deletes them, and nobody else's" |
| A plugin reading or clearing another plugin's cached values | Keys and own tags by the plugin core made the context for (`pluginOf`), never one it names; content tags only core clears | `shade/test/modules/cache/cache/server/cache.test.ts`: "keeps each plugin's values and tags to itself", "refuses a plugin without the cache capability, core's own contexts and a context a plugin made up", "refuses content tags it may not clear and tags that are not one" |
| A plugin's cache serving content that changed, in this or another container | Content tags cleared on every content event as one Redis write; a value read before a change is never kept as current; every value expires within a day | `cache.test.ts`: "clears an entry's and its collection's tags when it is saved, published, unpublished, trashed, restored or a version comes back, from another container", "clears `media` when a media item changes and `site` when the site settings do", "wraps a read: runs it once, keeps null too, and never keeps what a clear during the read made stale" |
| A plugin filling Redis's memory through its cache | At most `maxKeys` values of at most `maxValueBytes` each, the oldest written dropped past it; every value with an expiry | `cache.test.ts`: "keeps to the plugin's quotas …", "gives every value an expiry …"; `shade/kernel/coordination/contract.ts`: "keeps at most a group's limit of values, dropping the oldest written" (memory ports and Redis) |
| A plugin or a save broken by Redis being down | The cache reads as a miss and its writes and clears do nothing, logged | `cache.test.ts`: "reads as a miss when Redis does not answer, and never breaks the plugin or a save; it logs" |
| A content clear lost while Redis was down, so a stale value is served once it answers again | The container owes it and moves the content epoch on at its next cache call or within 5 seconds: every value misses once | `cache.test.ts`: "never serves what a content clear lost while Redis was down would have cleared …", "makes good a lost content clear with the retry alone …"; `apps/api/test/bootstrap/follow.test.ts`: "makes good a content clear of the plugins' cache owed while Redis was down every 5 seconds …" |
| A job for later held only in Redis, lost with it (point 8) | A waiting job is a row until it is due; Redis holds only what is due | `queue.test.ts`: "keeps a job for later in Postgres until it is due (point 8)" |
| A moved reminder sent at its old time too (point 8) | One waiting job per key, replaced by the next | `queue.test.ts`: "keeps one waiting job per key, replaced by the next, and takes it back (point 8)"; `shade/test/modules/notify/notify/server/notify.test.ts`: "waits on the queue with its time and key, moved and called off with it, and is sent by its job when due (point 8)" |
| A person's data kept in finished jobs (point 8) | A finished job's data is cleared; finished jobs are purged after their period | `queue.test.ts`: "purges finished jobs after 7 days, never waiting ones (point 8)" |
| An email sent after its person was erased (point 8.2) | Its job sends only while its log entry still waits | `shade/test/modules/email/email/server/email.test.ts`: "does not lose an email when the provider is down: it tries again later, then gives up" (an entry erased while it waits is not sent) |
| A plugin queuing work it may not, or another plugin's (point 8.4) | `enqueueJob` only from the plugin's own context, with the `queue` capability, for its declared jobs; each runs as the plugin | `shade/test/kernel/queue/module-jobs.test.ts`: "refuses core's own contexts, a plugin without the capability, and a job the manifest does not have", "runs a job the plugin asked for in its change later, as the plugin's own actor, once it is due" |
| A backup read by whoever gets the bucket (it holds personal data) (point 9.3) | Encrypted before upload with a key that never goes to the bucket; the bucket the client's own, in the EU | `shade/test/modules/backups/backups/server/crypto.test.ts`: "writes what it holds as ciphertext, with a salt of its own each time"; `shade/test/modules/backups/backups/server/backup.test.ts`: "stores the dump and the media tar encrypted, then a manifest that says what is in them" |
| A stolen bucket key deleting the backups (point 9.4) | Object lock advised; the alert when no good backup is younger than 26 hours | `backup.test.ts`: "raises no alert while a good backup is younger than 26 hours, and one when the last good one is older" |
| A half or failed dump kept as a good backup (point 9.2) | A child's error makes the stream throw; the manifest goes last; a failed run deletes nothing | `backup.test.ts`: "stores nothing as good when the dump fails, records why without secrets, and says so in the status and the alert", "deletes the backups past retention only after a good one is stored, and clears unfinished folders a day old" |
| A restore over a live database by mistake (point 9.6) | Refused unless empty; `--replace` refused while a worker is alive, then asks for the instance's address typed back | `apps/api/test/console/restore.test.ts`: "refuses a database that is not empty, and with --replace asks for the instance's name before it empties anything", "with --replace refuses while a worker wrote its heartbeat in the last two minutes, before it asks or empties anything" |
| A tampered backup restored (points 9.3 and 9.6) | SHA-256 of each stored part in the manifest, checked before restore; AES-GCM frames refuse altered, moved or cut data | `crypto.test.ts`: "refuses another key, a changed byte, a cut part, frames out of order and what is not a part"; `shade/test/modules/backups/backups/server/rehearsal.test.ts`: "checks a backup through, and refuses one whose part was changed, cut or taken away"; `restore.test.ts`: "does not touch the database when the backup does not check out, even with --replace and the right name" |
| A restore bringing back erased personal data (point 9.6) | Erasures after the backup listed for an admin to redo, the instance left in maintenance mode; backups expire by retention | `restore.test.ts`: "with --replace and the name typed back, empties the database, restores, and lists the erasures made after the backup"; `rehearsal.test.ts`: "lists the erasures made after a moment, for an admin to do again" |
| The rehearsal reaching the live database (point 9.7) | Its own address, refused when it is the instance's database; a scratch database that holds anything is refused and left as it was | `apps/api/test/config.backups.test.ts`: "give the rehearsal its scratch database and the backup before migrations by default, and refuse a scratch database that is the one in use"; `rehearsal.test.ts`: "refuses a scratch database that holds something, and leaves it as it is" |
| Back up now used to start backups over each other (point 9.8) | Settings rights only; refused while a backup runs or one is asked for; the job takes the scheduled run's lease | `shade/test/modules/backups/backups/server/manual.test.ts`: "asks for a backup once, audited, and refuses an editor, an instance with no target and a second asking", "has the worker take the backup as the system under the scheduled backup's lease, and wait while that lease is held" |
| SHADE's database user doing more than it needs (point 9) | Three roles, none a superuser or able to create databases or roles: the owner only where the schema changes, the running role owning nothing, the backup role read-only | `test/scripts/deploy-template.test.ts`: "runs SHADE as a role that owns nothing, migrates as the owner and backs up as the backup role, all made by an init script, and keeps the bootstrap superuser to itself (decision 0007 point 9)", "mounts each secrets volume only where it is read: the superuser's password in Postgres alone, the backup key never in public"; `test/scripts/architecture/architecture.test.ts`: "uses the database owner's address only in the files OWNER_USERS lists, and lists none that does not" |
| Row-level security skipped because SHADE runs as a superuser, a role with BYPASSRLS, a table's, a schema's or the database's owner, or a member of one (point 9) | The start refuses such a role, and `doctor` reports it; the templates run as `shade_app`, which owns nothing | `shade/test/kernel/db/roles.test.ts`: "refuses a superuser, which also owns the tables here", "refuses a role that bypasses row-level security", "refuses a role that owns a table", "refuses a member of a table's owner, which acts as the owner (GRANT shade TO shade_app)", "refuses the owner of a schema, or a member of its owner: it could make or replace the tables in it", "refuses the owner of the database, or a member of its owner"; `apps/api/test/console/doctor.test.ts`: "fails for a running role row-level security would not apply to, with the fix" |
| A new migration's or plugin's table the running role cannot use, or may change (point 9) | The owner's default privileges give every table it makes the running role's reads and writes and the backup role's reads, never more | `shade/test/kernel/db/roles.test.ts`: "gives the running role a new migration's tables and sequences, and the backup role read only" |
| A stolen admin session downloads a backup (point 10.2) | Signing in again with the password and a second factor; a five-minute ticket for one backup, in its session | `shade/test/modules/backups/backups/server/download.test.ts`: "lists the good backups in the bucket, and asks for a second factor that is set up", "streams the backup its ticket was given for, and ends the stream with an error when a part does not match its manifest"; `shade/test/modules/team/team/server/take-data.test.ts`: "binds a ticket to its kind and its options, takes it once, and checks what to take before signing in again"; `apps/api/test/http/controllers/take-data.test.ts`: "refuses editors, tokens and other sites, and answers 404 for another kind and where backups are not set up" |
| An admin takes everyone's data (point 10) | The file is encrypted and the key is not in the admin; admins only; every download audited and emailed to all admins, refused until email is set up | `download.test.ts`: "stays with the admin role: never a custom role's, a plugin's, an automation token's or MCP's", "streams the backup as it is in the bucket, with a README and no key, audited with the IP hashed"; `take-data.test.ts`: "refuses every core kind to editors, to tokens and to plugins: each kind's action decides", "refuses until email is set up, so every admin is always told" |
| A downloaded file left on a laptop (point 10.3) | Encrypted with a key that is not with it | `crypto.test.ts`: "refuses another key, a changed byte, a cut part, frames out of order and what is not a part" |
| The bucket's keys leaking to the browser (point 10.3) | The API streams the parts; no signed link, no key in any answer | `take-data.test.ts` (the API's): "lists, confirms and streams the .tar to an admin, as a file to save with its size"; `download.test.ts`: "streams the backup as it is in the bucket, with a README and no key, audited with the IP hashed" |
| A part changed in the bucket handed over as good (point 10.3) | Each part's size and hash checked while it streams; a mismatch ends the download with an error | `download.test.ts`: "streams the backup its ticket was given for, and ends the stream with an error when a part does not match its manifest" |
| Downloads used to load the server or the bucket (point 10.6) | One at a time per instance, five a day | `take-data.test.ts`: "makes one of each kind at a time, gives the lease back when a stream ends or fails, and allows five a day" |
| A changed or forged file given to `restore --from` (point 10.7) | Each part's hash and every encrypted frame checked with the instance's key before the database is touched; a file not made with that key does not open | `restore.test.ts`: "refuses a file that is no tar, one cut short, and a changed part, before the database is touched", "checks and restores from the file with no bucket at all, as from the bucket" |
| A stolen admin session exports everyone's data (point 11.5) | Sign in again (password and second factor, five-minute ticket); no tokens; admins only; audited and emailed to all admins; five a day | `shade/test/features/instance-export/server/export.test.ts`: "stays with the admin role: never a custom role's, a plugin's, an automation token's or MCP's", "asks for a second factor that is set up and the right password, and takes a ticket only once, in its session", "runs five times a day at most; one that stops part way counts and frees the lease", "refuses until email is set up, so every admin is always told"; `e2e/tests/take-data.spec.ts`; the access sweep (`apps/api/test/sweep/access-table.ts`) |
| Secrets or password hashes in the export (point 11.3) | An allow-list of columns per kind; plugin settings marked secret stripped by core | `export.test.ts`: "streams a .tar whose files match the manifest, holds the content and no secret, and is audited before the first byte" (a fixture with known secrets, searched for in the export) |
| People or secrets in a content export (point 11.12) | The instance export's allow-lists; the content scope writes no team, users, submissions or plugin data; console only | `shade/test/features/instance-export/server/content.test.ts`: "holds the content and settings, and no person or secret" (people and secrets seeded and searched for byte for byte), "is the console's only"; `apps/api/test/console/export.test.ts` |
| A plugin's export writing outside its folder (point 11.4) | Relative paths of plain parts, each once, checked against the first pass | `export.test.ts`: "refuses a path outside the plugin's folder or written twice, and a file that differs the second time" |
| An export left on a laptop (point 11.6) | Not encrypted by design; the screen and the email say so; the encrypted backup stays the way to keep a copy | none |
| An erased person coming back through an import (point 11.7) | The import lists erasures made after the export, as restore does | To be built |
| A changed export file given to the import (point 11.7) | Every file's SHA-256 against the manifest before anything is written; an empty instance only | For a content export (point 11.12): `shade/test/features/instance-export/server/import.test.ts`, "refuses a file that differs from its manifest, or holds more, before anything is written", "loads into an empty instance only, from the console only, as an admin"; an instance's export: to be built |
| A content export carrying content that harms (an SVG with script, a disguised file, entries the checks refuse) (point 11.12) | Its media through every check of an upload; every entry through its collection's schema, json checks and reference checks; settings through their own services | `import.test.ts`, "gives the same entries, media and settings…"; the media and entries tests of `uploadMedia` and the save checks |
| Scripts or event attributes in imported HTML (point 11.10) | Parsed into tree nodes and rich text through allow-lists; `validateTree` refuses `script`, `on*`, `javascript:` and `srcdoc`; no `embed` nodes | `packages/tree/test/validate.test.ts`, `packages/tree/test/validate.rules.test.ts`, `packages/tree/test/urls.test.ts`; the importer's own to be built |
| A hostile WordPress site answering the REST API (huge or malformed JSON, redirects elsewhere) (point 11.9) | `pluginFetch`'s size cap and redirect checks; each item checked against a schema before it is used | To be built |
| The application password leaking (point 11.9) | A secret setting sealed with the vault, sent only to the site's origin over https, never in the audit or error log; the admin is told to revoke it after the move | To be built |
| SSRF through media URLs (point 11.9) | Only the origin of the site setting, through `pluginFetch`: public addresses, pinned, redirects checked hop by hop | `shade/test/kernel/outbound.test.ts`, `shade/test/modules/packages/packages/server/network.test.ts` |
| A harmful media file (SVG with script, a disguised type) (point 11.10) | `uploadMedia` sniffs the type, checks SVG and applies the size limits | `shade/test/modules/media/media/server/media.test.ts`, `shade/test/modules/media/media/server/svg.test.ts`, `shade/test/modules/media/media/server/sniff.test.ts` |
| Imported redirects sending visitors elsewhere (point 11.10) | Redirects made only from old permalinks to paths on the site | To be built |
| A replaced `APP_SECRET` still opening what is stored, because old values are never sealed again (point 12) | `rotate-secrets` seals everything again with the current key, plugins' own values through `onSecretsRotated`; Settings warns while `APP_SECRET_PREVIOUS` is set | `shade/test/modules/packages/packages/server/secrets-rotation.test.ts`: "seals core's stores and the plugins' own values again, once, and audits it as the system"; `shade/test/modules/team/team/server/secrets-rotation.test.ts`: "keeps asking for and accepting the code with the old secret in APP_SECRET_PREVIOUS, until it is sealed again"; `e2e/tests/health.spec.ts`: "warns on Settings while APP_SECRET_PREVIOUS is set, with what is left to seal again" |
| A value opened with the wrong key during a rotation | Each `v2` value names its key; GCM refuses any other; a value no key opens is left and counted, never replaced | `shade/test/kernel/vault.test.ts`: "opens what a previous key sealed, v2 by its key id and v1 by trying the keys in order", "seals again with the current key only what an older key sealed, and says which are current without opening them" |

## Revisit when
- Better Auth verifies signed cookies with more than one secret: then sessions could survive a rotation (point 12.2).
- A plugin needs data outside Postgres: then a data source ([0008](0008-content.md)), not
  a second database.
- Redis's memory shows in the small-server budget.
- A host can't run Redis next to the instance (a managed Redis then, on the instance's private network).
- A trusted plugin needs Redis itself, beyond the ports: a raw capability with a key prefix per plugin, never across
  prefixes, with its own record.
- A client needs less than a day of possible loss: then point-in-time recovery.
- A database grows past what a nightly dump does in an hour.
- Moving between hosts needs more than a restore: then the import of an export (point 11.7).
- The survey of clients' WordPress sites is done: points 11.8 to 11.11 are rewritten around it before Part 2 is built.
- A site's REST API is switched off: the WXR file, once an XML parser is approved.
- An untrusted plugin needs a cache beyond kv with `ttlMs`: the bridge's `cache.*` behind the same capability (point 3).
