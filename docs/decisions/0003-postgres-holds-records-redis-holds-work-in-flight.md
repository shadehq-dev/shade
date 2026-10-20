# 0003 — Postgres holds every record; Redis holds only work in flight

**Status: Proposed** (20 October 2026). Consolidates the two stores every instance has and what goes in each: old record
old 0043 (point 7, Postgres the only database), and the places where processes share state today: old 0011 (the plugin
switch re-read every 5 seconds, the advisory lock on switching), old 0036 (custom roles re-read), old 0049 (the Site URL
read at most every 10 seconds), old 0034 (the sandbox reload across processes), old 0026 and old 0035 (jobs on the
single-runner lock), old 0054 (the alerts job on the API's pool), old 0053 and old 0069 (rate limits).

## Context
Postgres has been SHADE's only database. Old 0043 point 7 closed the roadmap item "other databases": splitting plugin
data into other databases would lose the transactions, foreign keys, privacy and retention queries and the single backup
that span core and plugins. It left one idea open: a SQLite file per sandboxed plugin as its own storage.

Several processes of one instance already share state, all through Postgres:
- **The plugin switch**: each process re-reads which plugins are on every 5 seconds (`PLUGIN_SWITCH_REFRESH_MS` in
  `apps/api/src/bootstrap/runtime.ts`); the process that switched re-reads at once (old 0011). Custom roles are re-read
  on the same tick (old 0036), and so is the version of the uploaded plugins, so a change reloads the sandbox in every
  process within seconds (old 0034).
- **The Site URL** is read at most every 10 seconds (`Runtime.siteOrigin()`), and the admin's frame origins on the same
  rhythm (old 0049).
- **Restart requests** after a plugin install: each process checks every 5 seconds whether an admin asked for a restart
  (`apps/api/src/server.ts`).
- **Jobs** (core's and plugins') run on the admin role. With several replicas, one runs a job at a time: each run holds
  `pg_try_advisory_xact_lock` on the job's name (`shade/platform/plugins/loader.ts`). The retention purge (old 0026),
  the schedules job (old 0035) and the security alerts job (old 0054) use it. The alerts job does its checking on the
  API's pool, not in the job runner's transaction, so it commits before it emails. Plugin switching is serialised with
  an advisory lock (`shade:plugins`), so a plugin and its requirement cannot be switched off together.
- **Rate limits** are fixed-window counters in Postgres (`rate_limits`, `shade/platform/protection/protection.sql.ts`),
  each attempt counted in one statement (an upsert), so a burst at once never passes the limit (old 0069 point 4).
  Sign-in limits count IPv4 addresses as they are, IPv6 by /64, IPv4-mapped addresses as IPv4, and per account
  (old 0069). Visitor routes are counted per IP before the session is read (old 0053 point 3).

Polling is slow to react and does work when nothing changed. The services planned for plugins (supervised services, a
job queue with retries, live updates; [0010](0010-services-shade-gives-plugins.md)) need leases, queues and messages
between containers that Postgres does poorly. Dimitri chose (20 October 2026) to require Redis on every instance, "in
case any plugin wants to use them".

What changed against the old records: Redis joins Postgres in every instance; leases, messages and rate-limit counters
move to it, behind interfaces. Old 0043 point 7 stands. Its SQLite idea is dropped: an untrusted plugin's storage stays
in Postgres, and every plugin gets key-value storage there ([0010](0010-services-shade-gives-plugins.md)).

## Decision
1. **Postgres is the only database of record.** Anything that must survive, be backed up, be exported or be erased lives
   in Postgres: content, accounts, settings, the audit and error logs, plugins' tables, plugins' key-value data (with
   atomic counters), dead letters of the job queue, outgoing webhooks' delivery logs, supervised services' status,
   visitor memberships, idempotency keys and their stored answers, and every outbox row a queue is fed from. One backup
   holds an instance's records. Privacy's find, export and erase and retention's purge are queries on one database
   ([0018](0018-privacy-and-the-european-market.md)).
2. **Redis is required on every instance**, as part of it ([0002](0002-an-instance-anywhere-docker-runs.md)). The API
   refuses to start without it, so no plugin and no part of core needs a fallback. It is reached only on the instance's
   own network, with a password, at an address `config.ts` reads (to be built).
3. **Redis is always behind SHADE's own interfaces.** Core and plugins never import a Redis client; a lint rule keeps it
   out of plugins and out of core outside its one driver (to be built). The interfaces:
   - **Leases**: the single-runner lock of core's and plugins' jobs, and singleton supervised services. A lease has an
     owner and an expiry and is renewed while the work runs. Replaces the advisory locks of jobs.
   - **Queues**: the job queue's work in flight, with retries ([0010](0010-services-shade-gives-plugins.md)). A job that
     runs out of retries becomes a dead letter in Postgres.
   - **Messages between containers**: the plugin switch, custom roles, the Site URL and frame origins, the sandbox
     reload and restart requests are announced when they change, and each process re-reads from Postgres when told.
     Replaces the polling above; a slow re-read stays as a safety net. Live updates to browsers (server-sent events) fan
     out through it too.
   - **Rate-limit counters**: the same limits as today, per address (IPv4 as is, IPv6 by /64, mapped addresses as IPv4)
     and per account, each attempt counted atomically, so a burst at once still never passes a limit.
   - **Caching**: the OpenAPI document (today built once per process and kept until a plugin is switched), read models,
     and what plugins cache through the SDK.
4. **Redis holds nothing that cannot be rebuilt.** Losing Redis loses work in flight and counters, never a record:
   - leases expire, and the next runner takes the work over; every job is idempotent, so running one twice changes
     nothing;
   - queues are fed again from Postgres outbox rows that are not marked done;
   - messages that were missed are caught by the slow re-read;
   - caches are rebuilt on the next read;
   - rate-limit counters start again from zero (see *Threat model*).
5. **Migration is gradual** (to be built). What exists today stays until its replacement is built and tested: Postgres
   advisory locks for jobs, the 5- and 10-second polling, and Postgres rate limits (`rate_limits`, kept a
   day under the retention kind `request-protection`, old 0026). Each move is its own pull request with its tests, and
   behaviour stays the same for callers. Switching plugins keeps its Postgres advisory lock: it guards a transaction on
   records, not work in flight.
6. **A plugin needing data outside Postgres gets a data source**, never a second database
   ([0005](0005-collections-fields-languages-and-media.md)).

## Rejected alternatives
- **Redis optional.** Every plugin and service using it would need a Postgres fallback, tested both ways. Requiring it
  costs one small container per instance.
- **Redis as a store of record.** It is not in the backup, export or erase; persistence settings vary by host; and a
  record split between two stores loses transactions and foreign keys.
- **A second database per plugin** (old 0043 point 7), or a SQLite file per untrusted plugin (old 0044's open idea).
  Loses joins, transactions, privacy and retention across plugins, and the single backup.
- **Postgres-only messaging with LISTEN/NOTIFY.** Each process would hold one extra connection outside the pool,
  notifications sent while a listener is disconnected are lost, payloads are capped at 8,000 bytes, and it gives no
  leases, queues or counters. With Redis required for those, one mechanism is simpler.
- **Keeping the polling.** Seconds of delay after every switch, and work every few seconds in every process when nothing
  changed.

## Threat model
| Threat | Defence | Proven by |
| --- | --- | --- |
| A burst of sign-in attempts passing a limit at once | Each attempt counted in one atomic step: today a Postgres upsert, later a Redis increment | `apps/api/src/routes/auth-limits.test.ts`: "holds under a burst of attempts at once: each one is counted in one statement (unlike GHSA-44jh-23m7-hpcf)"; `shade/platform/protection/protection.test.ts`: "never lets concurrent requests past the limit" |
| Guessing passwords around the limits from many addresses | Per-account limits beside per-address ones; IPv6 by /64; mapped addresses as IPv4 | `auth-limits.test.ts`: "limits signing in to 20 a quarter hour for one address, from 21 networks; other accounts still get in", "is limited per IPv6 /64: a fresh address in the same network gets no new budget", "counts an IPv4-mapped IPv6 address as its IPv4 address"; `apps/api/src/http/middleware/protection.test.ts`: "limits one account however many addresses ask for it" |
| A counter reset by a Redis restart letting a burst through | Counters reset only with Redis; the per-account limits and the window still hold for the next attempts; a Redis restart is logged | To be built (until then counters are in Postgres and survive restarts) |
| A forged message between containers (a fake "plugin switched" or "restart") | Redis only on the instance's network, with a password; a message only says "re-read", and the process reads the truth from Postgres | To be built |
| A lease lost mid-job, so a job runs twice | Jobs are idempotent; a lease is renewed while the job runs and checked before it commits | To be built; today: `shade/platform/plugins/loader.test.ts`: "skips a run when another process holds the job lock, and reports errors" |
| Work lost when Redis is lost | Queues are re-fed from Postgres outbox rows not marked done; dead letters are in Postgres | To be built |
| A plugin reaching Redis directly (reading another plugin's queue, flushing counters) | No Redis client in the SDK; a lint rule; untrusted plugins have no network access to it | To be built |
| Records kept only in Redis, so a backup or an erase misses them | Everything that must survive is in Postgres (point 1); review of each service against it | Review; no test |

## Consequences
- Every instance runs one more container; the budget in [0002](0002-an-instance-anywhere-docker-runs.md) has it.
- The deployment template and the development `docker-compose.yml` gain a Redis service, and the test suites a Redis for
  the tests that need one.
- A Redis client is a new dependency, asked for when the work starts.
- The plugin SDK offers leases, queues, messages, cache and counters as services, never Redis itself
  ([0009](0009-the-sdk-contract-and-where-plugins-appear.md)).
- The retention kind `request-protection` keeps covering idempotency keys; rate-limit counters leave it when they move
  to Redis, where they expire with their window.

## Revisit when
- A plugin needs data outside Postgres: then a data source ([0005](0005-collections-fields-languages-and-media.md)), not
  a second database.
- Redis's memory shows in the small-server budget.
- A host can't run Redis next to the instance (a managed Redis then, on the instance's private network).
