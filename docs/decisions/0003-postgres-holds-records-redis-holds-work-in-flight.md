# 0003 — Postgres holds every record; Redis holds only work in flight

**Status: Accepted** (21 October 2026; written 20 October 2026, names revised 21 October 2026). Consolidates the two stores every instance has
and what goes in each: old record old 0043 (point 7, Postgres the only database), and the places where processes share
state today: old 0011 (the plugin switch re-read every 5 seconds, the advisory lock on switching), old 0036 (custom
roles re-read), old 0049 (the Site URL read at most every 10 seconds), old 0034 (the sandbox reload across processes),
old 0026 and old 0035 (jobs on the single-runner lock), old 0054 (the alerts job on the API's pool), old 0053 and old
0069 (rate limits).

*Amended* in place on 21 October 2026, settled with Dimitri: point 3 (who takes a schedule's lease, and what `croner`
does).

*Amended* on 21 October 2026: paths and names updated for naming pull requests 2 and 3 ([0004](0004-the-code-and-the-api.md) point 18).

*Amended* on 22 October 2026 (the Redis pull request, plugin platform design §7.1 item 4): point 2's address and point
3's ports and lint rule are built. `REDIS_URL` is required and start-up refuses a Redis that does not answer; the five
ports are on every request's context (on Redis, and in memory for tests, one contract for both), not yet used by
anything; `pnpm lint` keeps `ioredis` in `apps/api/src/redis/`; the development and test compose files and the
deployment template have Redis with `noeviction` and no persistence. The *Threat model* says what proves each.

*Amended* on 22 October 2026, settled with Dimitri: the Redis server SHADE ships is **Valkey** (BSD-licensed, the Linux
Foundation's fork of Redis 7.2, speaking the same protocol), because Redis 8 changed its licence to AGPLv3, RSALv2 or
SSPL, and SHADE promises clients no licence questions (point 2; *Rejected alternatives*). "Redis" stays the name of the
role in code, settings and docs (`REDIS_URL`, the `redis` service); any server that speaks the Redis protocol works.

*Amended* on 22 October 2026 (the worker container role pull request, plugin platform design §7.1 item 6): point 3's
leases are used. Core's and plugins' schedules run on the worker container role through the kernel's `Scheduler`: each
due time is taken once across workers (`once`, SET NX PX, a key of its own beside the leases), and the run holds the
schedule's lease, renewed while it goes on and checked before its transaction commits; a lost lease aborts the run and
rolls it back. The advisory locks of schedules are gone (point 6). The worker's heartbeat is a cache key with a time to
live. The *Threat model* says what proves each.

*Amended* on 22 October 2026 (messages replace polling, plugin platform design §7.1 item 5): point 3's messages are
built and point 6's 5- and 10-second polling is gone. The plugin switch, custom roles, the untrusted plugins, the Site
URL with the frontends and frame origins, and restart requests are announced on their channels after the change
commits, and every container re-reads them from Postgres at once, every 60 seconds in case a message is lost, and at
once when Redis comes back (the untrusted plugins' switch every 5 seconds, [0007](0007-trusted-and-untrusted-plugins.md)).
The *Context* says what was polled before; the *Threat model* names the tests.

*Amended* on 22 October 2026 (the cron schedules pull request, plugin platform design §7.1 item 7): point 3's leases
hold cron schedules too, and `croner` works out their due times (built); the `site` message also carries a change of
the site's time zone, which plugins' cron schedules without one of their own run in.

*Amended* on 22 October 2026 (the kv pull request, plugin platform design §7.1 item 8): point 4 is built. Every
plugin's kv is in Postgres (`plugin_kv`), untrusted plugins' moved there from `uploaded_plugin_data`; Redis holds
nothing of kv yet, since nothing needs counters or expiry faster than Postgres gives them. The threat model's row on
records kept only in Redis names kv's tests.

## Context
Postgres has been SHADE's only database. Old 0043 point 7 closed the roadmap item "other databases": splitting plugin
data into other databases would lose the transactions, foreign keys, privacy and retention queries and the single backup
that span core and plugins. It left one idea open: a SQLite file per sandboxed plugin as its own storage.

Several processes of one instance shared state, all through Postgres, when this record was written (the polling below was
replaced by messages on 22 October 2026, point 3):
- **The plugin switch**: each process re-reads which plugins are on every 5 seconds (`PLUGIN_SWITCH_REFRESH_MS` in
  `apps/api/src/bootstrap/runtime.ts`); the process that switched re-reads at once (old 0011). Custom roles are re-read
  on the same tick (old 0036), and so is the version of the untrusted plugins, so a change reloads the sandbox in every
  process within seconds (old 0034).
- **The Site URL** is read at most every 10 seconds (`Runtime.siteOrigin()`), and the admin's frame origins on the same
  rhythm (old 0049).
- **Restart requests** after a plugin install: each process checks every 5 seconds whether an admin asked for a restart
  (`apps/api/src/server.ts`).
- **Schedules** (core's and plugins', called jobs until 21 October 2026) run on the `admin` container role. With several
  replicas, one runs a schedule at a time: each run holds `pg_try_advisory_xact_lock` on the schedule's name
  (`shade/kernel/plugins/loader.ts`). The retention purge (old 0026), the scheduled-publish schedule (old 0035) and
  the security alerts schedule (old 0054) use it. The alerts schedule does its checking on the API's pool, not in the
  schedule runner's transaction, so it commits before it emails. Plugin switching is serialised with an advisory lock
  (`shade:plugins`), so a plugin and its requirement cannot be switched off together.
- **Rate limits** are fixed-window counters in Postgres (`rate_limits`, `shade/kernel/protection/protection.sql.ts`),
  each attempt counted in one statement (an upsert), so a burst at once never passes the limit (old 0069 point 4).
  Sign-in limits count IPv4 addresses as they are, IPv6 by /64, IPv4-mapped addresses as IPv4, and per account
  (old 0069). Visitor routes are counted per IP before the session is read (old 0053 point 3).

Polling is slow to react and does work when nothing changed. The capabilities planned for plugins (processes, a queue
with retries, live updates; [0010](0010-services-shade-gives-plugins.md)) need leases, queues and messages between
containers that Postgres does poorly. Dimitri chose (20 October 2026) to require Redis on every instance, "in case any
plugin wants to use them".

What changed against the old records:
- Redis joins Postgres in every instance; leases, messages and rate-limit counters move to it, behind ports. Old 0043
  point 7 stands. Its SQLite idea is dropped: an untrusted plugin's storage stays in Postgres, and every plugin gets kv
  storage there ([0010](0010-services-shade-gives-plugins.md)).
- Where Redis sits in the code (Dimitri, 21 October 2026): the kernel declares the ports only; the providers that use
  them are in foundation; the Redis client lives only in `apps/api`. A raw Redis capability for trusted plugins is not
  offered now.
- **Names** (Dimitri, 21 October 2026; the glossary is shade-docs `content/3.developers/0.glossary.md`): **schedules**
  (was "jobs"; a **job** is now only a queued job), **processes** (was "supervised services"), **kv** (was "key-value
  storage"), **ports** and **drivers**, **user role memberships** (was "visitor memberships"), **container role** in
  full. Where code still uses an old name it is renamed by the naming pull requests
  ([0004](0004-the-code-and-the-api.md) point 18).

## Decision
1. **Postgres is the only database of record.** Anything that must survive, be backed up, be exported or be erased lives
   in Postgres: content, accounts (the team's and users'), settings, the audit and error logs, plugins' tables, plugins'
   kv data (with atomic counters), dead letters of the queue, outgoing webhooks' delivery logs, processes' status, user
   role memberships, idempotency keys and their stored answers, and every outbox row a queue is fed from. One backup
   holds an instance's records. Privacy's find, export and erase and retention's purge are queries on one database
   ([0018](0018-privacy-and-the-european-market.md)).
2. **Redis is required on every instance**, as part of it ([0002](0002-an-instance-anywhere-docker-runs.md)). The API
   refuses to start without it, so no plugin and no part of core needs a fallback. It is reached only on the instance's
   own network, with a password, at an address `config.ts` reads (`REDIS_URL`; refused at start when it is missing,
   has no password or does not answer). The server is Valkey (BSD-licensed), which SHADE's compose files and
   deployment template ship; any server that speaks the Redis protocol works.
3. **Redis is always behind SHADE's own ports.** The kernel declares the ports, as interfaces only; the providers in
   foundation (kv, files, notify, live, webhooks) use them; the Redis client and the drivers that implement the ports
   live only in `apps/api` (`apps/api/src/redis/`). Core and plugins never import a Redis client; a lint rule keeps it
   out of plugins and out of everything but `apps/api`'s drivers (`eslint.config.mjs`). The ports (all built and on the
   service context; what uses each moves onto it in its own pull request, point 6):
   - **Leases** (built for schedules): the single-runner lock of core's and plugins' schedules, and singleton
     processes. A lease has an owner and an expiry and is renewed while the work runs. It replaced the advisory locks of
     schedules. The kernel's `Scheduler` takes each due time once across workers, then the schedule's lease for the
     run; the `croner` library only works out when a cron schedule is next due
     ([0010](0010-services-shade-gives-plugins.md) point 17).
   - **Queue**: the queued jobs in flight, with retries ([0010](0010-services-shade-gives-plugins.md)). A job that runs
     out of retries becomes a dead letter in Postgres.
   - **Messages between containers** (built): the plugin switch, custom roles, the Site URL and frame origins, the
     sandbox reload and restart requests are announced when they change, and each process re-reads from Postgres when
     told. Replaces the polling above; a slow re-read stays as a safety net. Live updates to browsers (server-sent
     events) fan out through it too.
     - A service announces a change after its transaction commits (`announce`, `shade/kernel/coordination/follow.ts`),
       without waiting: the change is in Postgres, so a message that cannot be sent never fails or slows it.
     - The channels: `plugins` (a switch, a removed server package, an optional capability), `sandbox` (an untrusted
       plugin installed, updated or removed), `roles`, `site` (the Site URL, the site's time zone, which plugins' cron
       schedules without one of their own run in, the frontends, a plugin's settings, which may hold a framed address)
       and `restart`.
     - Each container follows them (`follow`; the API's `Runtime.follow()` and `followRestartRequests`): it re-reads
       at once on a message, at once when the connection to Redis comes back (`onReconnect`), and every 60 seconds
       (`SAFETY_REREAD_MS`), so a lost message delays a change by at most a minute. Re-reads never run twice at once.
       The untrusted plugins' switch and versions are the exception: compared every 5 seconds
       (`UNTRUSTED_SWITCH_REREAD_MS`; [0007](0007-trusted-and-untrusted-plugins.md) point 7), so a sandbox stop or
       switch never waits a minute.
     - The message says only "re-read"; Postgres stays the truth (the row of a restart request is the request).
   - **Counters**: the same rate limits as today, per address (IPv4 as is, IPv6 by /64, mapped addresses as IPv4) and
     per account, each attempt counted atomically, so a burst at once still never passes a limit.
   - **Cache**: the OpenAPI document (today built once per process and kept until a plugin is switched), read models,
     and what plugins cache through the SDK.
4. **kv is stored in Postgres.** A plugin's kv keys are records: durable, in the backup, found, exported and erased by
   privacy with the plugin's data. Redis only speeds up kv's counters and expiring keys, and holds nothing of kv that
   cannot be rebuilt from Postgres. Built (22 October 2026): `features/kv` keeps every key in `plugin_kv`; counters are
   one atomic statement there, and expired keys read as missing at once and are deleted by a core schedule. Redis is
   not used for kv yet; a speed-up comes only when a plugin needs one.
5. **Redis holds nothing that cannot be rebuilt.** Losing Redis loses work in flight and counters, never a record:
   - leases expire, and the next runner takes the work over; every schedule and queued job is idempotent, so running one
     twice changes nothing;
   - queues are fed again from Postgres outbox rows that are not marked done;
   - messages that were missed are caught by the slow re-read;
   - caches are rebuilt on the next read;
   - rate-limit counters start again from zero (see *Threat model*).
6. **Migration is gradual**. What exists today stays until its replacement is built and tested: Postgres rate limits
   (`rate_limits`, kept a day under the retention kind `request-protection`, old 0026); the advisory locks of schedules
   were replaced by leases with the worker container role. Each move is its own pull request with its tests, and
   behaviour stays the same for callers. Switching plugins keeps its Postgres advisory lock: it guards a transaction on
   records, not work in flight.
7. **A plugin needing data outside Postgres gets a data source**, never a second database
   ([0005](0005-collections-fields-languages-and-media.md)).

## Rejected alternatives
- **Redis optional.** Every plugin and capability using it would need a Postgres fallback, tested both ways. Requiring
  it costs one small container per instance.
- **Redis 8 as the server** (Dimitri, 22 October 2026). Redis 8 is licensed AGPLv3, RSALv2 or SSPL (Redis 7.4
  RSALv2 or SSPL only), so every client would inherit a licence question, which SHADE promises they never have. Valkey
  is BSD-licensed, speaks the same protocol and runs the same commands and Lua, so the drivers and the ports do not
  change.
- **Redis as a store of record.** It is not in the backup, export or erase; persistence settings vary by host; and a
  record split between two stores loses transactions and foreign keys. So kv lives in Postgres too.
- **A second database per plugin** (old 0043 point 7), or a SQLite file per untrusted plugin (old 0044's open idea).
  Loses joins, transactions, privacy and retention across plugins, and the single backup.
- **Postgres-only messaging with LISTEN/NOTIFY.** Each process would hold one extra connection outside the pool,
  notifications sent while a listener is disconnected are lost, payloads are capped at 8,000 bytes, and it gives no
  leases, queues or counters. With Redis required for those, one mechanism is simpler.
- **Keeping the polling.** Seconds of delay after every switch, and work every few seconds in every process when nothing
  changed.
- **A Redis client in core or the kernel.** Core would depend on one store's client; ports keep the kernel free of it,
  and tests and drivers can swap what is behind them.
- **A raw Redis capability for trusted plugins, now.** A plugin could read another plugin's queue or flush the counters,
  and its data would be outside the backup and privacy's reach. The ports cover what plugins need; a raw capability
  could come later, with a key prefix per plugin (see *Revisit when*).

## Threat model
| Threat | Defence | Proven by |
| --- | --- | --- |
| A burst of sign-in attempts passing a limit at once | Each attempt counted in one atomic step: today a Postgres upsert, later a Redis increment | `apps/api/src/routes/auth-limits.test.ts`: "holds under a burst of attempts at once: each one is counted in one statement (unlike GHSA-44jh-23m7-hpcf)"; `shade/kernel/protection/protection.test.ts`: "never lets concurrent requests past the limit" |
| Guessing passwords around the limits from many addresses | Per-account limits beside per-address ones; IPv6 by /64; mapped addresses as IPv4 | `auth-limits.test.ts`: "limits signing in to 20 a quarter hour for one address, from 21 networks; other accounts still get in", "is limited per IPv6 /64: a fresh address in the same network gets no new budget", "counts an IPv4-mapped IPv6 address as its IPv4 address"; `apps/api/src/http/middleware/protection.test.ts`: "limits one account however many addresses ask for it" |
| A counter reset by a Redis restart letting a burst through | Counters reset only with Redis; the per-account limits and the window still hold for the next attempts; a Redis restart is logged | To be built (until then counters are in Postgres and survive restarts) |
| A forged message between containers (a fake "plugin switched" or "restart") | Redis only on the instance's network, with a password; a message only says "re-read", and the process reads the truth from Postgres | The message: `shade/kernel/coordination/contract.ts` (run on the memory ports and on Redis): "carries only kind and version: a message says re-read, never the truth"; the password: `scripts/deploy-template.test.ts`: "runs Redis with a password, refusing writes when full instead of evicting, and keeping nothing on disk (decision 0003)"; the re-read: `apps/api/src/bootstrap/restart.test.ts`: "changes nothing for a forged message: the row is the request" |
| A lost message (Redis down while a change is announced) leaving a container on the old plugin switch, roles or Site URL | Postgres holds the change; every container re-reads every 60 seconds, the untrusted plugins' switch every 5 seconds, and everything at once when Redis comes back | `shade/kernel/coordination/follow.test.ts`: "catches a lost message with the safety re-read after 60 seconds", "re-reads at once after a reconnect, for the messages it may have missed"; `apps/api/src/redis/messages.test.ts`: "catches a change whose message was lost, within 60 seconds", "catches a lost message about an untrusted plugin's stop within 5 seconds, while the rest waits for 60", "re-reads at once when Redis comes back, for what it missed meanwhile" |
| A lease lost mid-run, so a schedule runs twice | Schedules and queued jobs are idempotent; a lease is renewed while the work runs and checked before it commits; a full Redis refuses writes (`noeviction`) instead of evicting a lease | The lease: `shade/kernel/coordination/contract.ts`: "aborts lost when a renewal fails", "raises the fencing token on every new holder", "marks a due time once across holders, until it expires"; schedules on leases: `shade/kernel/schedules/scheduler.test.ts`: "runs a schedule once per due time across workers", "skips a tick while the previous run goes on", "aborts a run whose lease is lost, and rolls its transaction back" |
| Work lost when Redis is lost | Queues are re-fed from Postgres outbox rows not marked done; dead letters are in Postgres | To be built |
| A plugin reaching Redis directly (reading another plugin's queue, flushing counters) | No Redis client in the SDK or core; the client only in `apps/api`; a lint rule; untrusted plugins have no network access to it; Redis only on the instance's network, with a password | `scripts/redis-imports.test.ts`: "refuses ioredis in shade/plugin-sdk/server.ts", "allows it in the API's Redis driver"; `scripts/deploy-template.test.ts`: "publishes no port, the database's least of all" |
| Records kept only in Redis, so a backup or an erase misses them | Everything that must survive is in Postgres (point 1), kv included (point 4); review of each provider against it | Review; for kv: `shade/features/kv/server/kv.test.ts`: "exports and erases a user's keys with the user account", "backs up a trusted plugin's keys when it is uninstalled, then deletes them, and nobody else's" |

## Consequences
- Every instance runs one more container; the budget in [0002](0002-an-instance-anywhere-docker-runs.md) has it.
- The deployment template and the development `docker-compose.yml` gain a Redis service, and the test suites a Redis for
  the tests that need one.
- A Redis client is a new dependency of `apps/api` only, asked for when the work starts.
- The plugin SDK offers the providers built on the ports (leases, the queue, messages, cache, counters, kv), never Redis
  itself ([0009](0009-the-sdk-contract-and-where-plugins-appear.md)).
- The retention kind `request-protection` keeps covering idempotency keys; rate-limit counters leave it when they move
  to Redis, where they expire with their window.

## Revisit when
- A plugin needs data outside Postgres: then a data source ([0005](0005-collections-fields-languages-and-media.md)), not
  a second database.
- Redis's memory shows in the small-server budget.
- A host can't run Redis next to the instance (a managed Redis then, on the instance's private network).
- A trusted plugin needs Redis itself, beyond the ports: a raw capability with a key prefix per plugin, never across
  prefixes, with its own record.
