# Kernel

A map of the code and tests for the kernel: what every part of SHADE builds on. Keep it true in the same pull request
as the code it describes.

The kernel holds the shared building blocks: error messages by key, principals and permissions, the database client
with its roles, scoped handle and row-level security, Redis behind the ports, logs, traces and metrics, circuit
breakers, outbound calls, background work (schedules, processes, thread tasks), and the module loader with its switch
and fault boundary. Features use it; it does not depend on a feature. Each feature's folder has its own map.

## Folders and main files (`shade/kernel/`)

| Path | What it holds |
| --- | --- |
| `errors.ts`, `messages.ts` | Error messages by key: `notFound`, `forbidden` and the rest. |
| `actor.ts`, `actions.ts`, `permissions.ts`, `context.ts` | Principals and roles, action registration with classes, grants and conditions, the context that records who acts. |
| `db/` | `client.ts`, `roles.ts` (the database's roles), `locks.ts`, `migrate.ts`, `columns.ts` (secret columns), `snapshot.ts`, `traced.ts`, `migrations/` (see its README). |
| `data/` | `scoped.ts` (the scoped database handle) and `module-data.ts`. `db/roles.ts` only creates the database roles; the row-level security policies are in `upgrades/row-security.ts` and `modules/row-tables.ts`. |
| `identity/` | Identity ids and tables. |
| `coordination/` | Redis behind the ports: leases, follow, breakers, with a memory version for one process. |
| `log.ts`, `log-context.ts`, `trace.ts`, `metrics.ts`, `scrub.ts` | Logs, traces and metrics, and what is scrubbed from them. |
| `breaker.ts`, `outbound.ts`, `outbound-limit.ts`, `outbound-errors.ts`, `internal-networks.ts`, `backoff.ts` | Circuit breakers, outbound calls with limits, refused internal addresses, retry timing. |
| `connections.ts` | Long-lived connections of a process. |
| `schedules/`, `processes/`, `modules/thread-tasks.ts`, `queue/`, `events/` | Cron and interval schedules, the process supervisor, thread tasks, the queue and the event bus (each has its own README). |
| `modules/` | The module loader, manifest parts, `define.ts`, switches, `requires`, contributions, signing, trust, capabilities, the fault boundary. |
| `registry.ts`, `ports.ts`, `feature.ts`, `module-switch.ts` | Feature registration, the ports features share, the module switch. |
| `protection/`, `providers/`, `upgrades/` | Abuse protection, provider readiness and upgrades (each has its own README). |
| `vault.ts`, `passwords.ts`, `tickets.ts` | Sealing secrets with versioned keys, password hashing, one-time tickets. |
| Small helpers | `canonical-json.ts`, `csv.ts`, `tar.ts`, `time.ts`, `languages.ts`, `read-capped.ts`, `rebuild-lease.ts`, `deliveries.ts`, `post-webhook.ts`, `webhook-addresses.ts`, `visitors.ts`, `spam.ts`, `version.ts`. |

The console's doctor is in `apps/api/src/console/`.

## Tests

Tests are in `shade/test/kernel/`, mirroring the source paths, for example `permissions.test.ts`, `breaker.test.ts`,
`vault.test.ts`, `module-switch.test.ts`, `db/`, `modules/`, `coordination/`, `schedules/` and `processes/`.
`decision-table.test.ts` checks the permission decision table (who may do what) against its snapshot. Tests that need Postgres run against the
slot set by `SHADE_TEST_SLOT`.

## Decision records

- [0003 The code and the API](../../docs/decisions/0003-the-code-and-the-api.md): error messages by key, naming.
- [0010 Permissions](../../docs/decisions/0010-permissions.md): principals, actions, grants, conditions.
- [0007 Postgres and Redis](../../docs/decisions/0007-postgres-and-redis.md): Redis behind the ports, the database's roles, the doctor.
- [0019 Kernel, modules and flavours](../../docs/decisions/0019-kernel-modules-and-flavours.md): the scoped handle, row-level security, the module switch and fault boundary.
- [0018 Errors, alerts and security testing](../../docs/decisions/0018-errors-alerts-and-security-testing.md): logs, traces, metrics, circuit breakers.
- [0013 Capabilities SHADE gives plugins](../../docs/decisions/0013-capabilities-shade-gives-modules.md): schedules, processes, thread tasks.
- [0014 One event bus and realtime](../../docs/decisions/0014-one-event-bus-and-realtime.md): long-lived connections.
- [0001 What SHADE is](../../docs/decisions/0001-what-shade-is.md): names in code and at runtime.
