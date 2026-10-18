# 0005 — One server per client

**Status: Accepted, amended by [0043](0043-headless-core-hosted.md)**

**Amended by** [0043](0043-headless-core-hosted.md) (point 5: RG Digital hosts and manages the instances; still one server and one database per client).

## Decision
Each client runs on their own server (Coolify): their own database, uploads, secrets and backups.
Clients' data is never combined in one database or process.

## Reasons
- Clean ownership and handover: the client owns the server and everything on it.
- No cross-tenant access bugs by construction; backups, restores and deletion are per client.

## Small-server budget (1–2 vCPU, 2 GB RAM)
| Process | Approx. memory |
| --- | --- |
| Coolify (app, proxy, Postgres, Redis) | 0.5–1 GB |
| Postgres for the client | 100–250 MB |
| API `admin` (+ `public`, or one `all`) | ~85 MB each; cap with `NODE_OPTIONS=--max-old-space-size` |
| Site `static` (Caddy) | ~20 MB |
| Site build on publish | 300–800 MB for a minute; can run in CI instead |
