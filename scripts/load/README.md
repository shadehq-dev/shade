# Load scripts

Small load tests for k6, run from k6's official Docker image (no install). They measure requests per second and the
p50, p95 and p99 durations of three hot paths against a running API: the content API, a site page through a plugin's
read model, and the team's sign-in. They change nothing but sessions, and they never run in CI.

| Script | What it asks | Needs |
| --- | --- | --- |
| `content.js` | A page of a collection's published entries, one entry by its slug, and `/site` (`/api/v1/content`) | `TOKEN` (a read or build token), `COLLECTION` (a collection with a public API), `SLUGS` (published entries' slugs, comma-separated) |
| `site-page.js` | One page by its slug from a read model, such as the website plugin's `/api/v1/content/website/pages/by-slug`; with `SITE_URL`, the built page too | `TOKEN`, `READ_MODEL` (the path), `PAGES` (slugs, comma-separated; an empty one is the home page) |
| `sign-in.js` | `POST /api/auth/login` | `PASSWORD`, `ACCOUNTS` (accounts `perf-0@shade.test` and on, all with that password; `EMAIL_PREFIX` and `EMAIL_DOMAIN` change the names), `PROXY_SECRET` and `ORIGIN` (below) |

Every script takes `BASE_URL` (the API, `http://host.docker.internal:4341` by default: from inside Docker the host is
`host.docker.internal`), `VUS` (virtual users, 20) and `DURATION` (`30s`).

## Running one

From `shade/`, with the API running (a test instance is best: `e2e/site-server.ts` starts one with content, the
plugins of `SHADE_E2E_PLUGINS` and a read token in `e2e/.data/site-token`):

```sh
docker run --rm -i -v "$PWD/scripts/load:/scripts" \
  -e BASE_URL=http://host.docker.internal:4341 -e TOKEN="$(cat e2e/.data/site-token)" \
  -e COLLECTION=website-posts -e SLUGS=bericht-1,bericht-2 -e VUS=20 -e DURATION=30s \
  grafana/k6:1.3.0 run --quiet /scripts/content.js
```

In Git Bash on Windows, put `MSYS_NO_PATHCONV=1` before `docker`, or it rewrites `/scripts/content.js` into a Windows
path. The image's tag is pinned: change it on purpose, not by pulling `latest`.

## Sign-in under load

Sign-in is rate limited per address (10 per quarter hour) and per account (20), `apps/api/src/http/limits.ts`, and its
password check is scrypt at full cost, a few a second per container by design (`features/team/server/crypto.ts`).
Without more, a load test measures the 429s. To measure the sign-in itself:

- make `ACCOUNTS` team members with one password on the test instance (`pnpm create-member`, or a seed);
- start the API with `SHADE_PROXY_SECRET` (32 characters or more) and pass the same as `PROXY_SECRET`: each request then
  names another client address (`X-Shade-Client-Ip`), as a static host's proxy does;
- set `ORIGIN` to the API's own address (`SHADE_API_URL`, such as `http://localhost:4341`) when k6 reaches it as
  `host.docker.internal`: sign-in refuses requests from other origins.

Never point these scripts at a client's instance: they sign in and fill the session table.

## From a Linux container

On Windows and macOS, Docker Desktop's port forward adds about 40 ms to every statement over about 16 KB on its way from
the host to a Postgres in Docker at `localhost` (measured with postgres.js alone: 1 ms up to 16,000 bytes, 44 ms from
16,500 on; read and publish speed RP4, 17 November 2026). From a Linux container on the same Docker network the same
statement takes a millisecond. So a script run from such a host measures the forward wherever a path sends large
statements (events with many moves, upserts of many rows), not SHADE.

`linux.mjs` runs a script of this folder where a server would: in `node:26-alpine` on the test containers' network
(`shade_default`), against `postgres-test` and `redis-test`, with SHADE's core installed there from the lockfile (the
store kept in the Docker volume `shade-load-cache`; the first run takes about a minute). From SHADE's folder:

```sh
node scripts/load/linux.mjs scripts/load/follow.ts
```

`--source <a SHADE checkout>` measures that checkout with this folder's scripts (main against a branch: before and
after). `POSTS`, `RUNS` and `SHADE_TEST_SLOT` pass through.

| Script | What it measures |
| --- | --- |
| `follow.ts` | Following addresses after one post's publish and after every post's address moved (`POSTS`, 5,300: as many moves, a hundred an event), and emitting 1, 53 and 500 `paths.addresses.moved` events in one transaction, one at a time and together; on the entry-probe fixture's posts, in JSON |

## Reading the numbers

The summary has `http_reqs` (requests per second) and, per named request, `http_req_duration` with p50, p95 and p99.
A run on one developer machine says how the paths compare and whether a change made one faster, not what a server
will do. The last measurements and what they led to are in the workspace (shade-workspace:
plans/performance-review-2026-11-14.md).

## Measuring an instance (`pnpm perf`)

`pnpm perf` measures an instance of a bigger client's size, and the same at a tenth of it, so a later change can be
checked against a table. It runs in the SHADE workspace only (it installs the website, payments, commerce and
appointments plugins next to `shade/`), on the test containers, from a Linux container as `linux.mjs` does:

```sh
SHADE_TEST_SLOT=8 pnpm perf --out <file>      # --scales 1,0.1 (default), --no-load, --keep; RUNS=3 for fewer runs
```

| File | What it does |
| --- | --- |
| `perf.mjs` | The entry: builds the API when needed, starts the container, runs the two scripts below for each scale, counts each call's statements from the test Postgres's log and prints the tables (Markdown with `--out`). |
| `seed.ts` | Makes the instance on a throwaway database of the test Postgres: the plugins packaged and installed as the browser tests' site run does, then content in bulk by SQL (10,000 posts with two languages and an image, 1,000 products, 500 images, about 20,000 addresses, 50 accounts with consent and orders, five lists of 2,000 contacts, 100,000 events, 20,000 audit rows, 20,000 webhook and 20,000 channel deliveries, the search index) at `scale` 1 or 0.1. Also usable alone from the container. |
| `perf-run.ts` | The timed calls of one instance: the hot paths of the 14 November review (full size) and the items of the 1 December evaluation, each a warm-up and five runs between two marker statements (`RUNS` changes the five). The heavy ones are made three times after the warm-up: `/pages`, the full address read, sign-in, the cart and the retention preview. The ones that change what the next sees are made three times without a warm-up: the privacy erase, the publish, the follows; and one purge is a single run. |
| `perf-load.ts` | Start-up and memory per container role, and k6's content API, site page and sign-in runs on the full instance. |

A call's statements are counted from Postgres's own log (`log_statement = all` on the instance's database only, switched
on after the seed), between the markers: no code of SHADE is changed for it. The instance's own polling (about 0.8
statements a second, measured in the Idle row) lands in every window, so the counts are net of it. Start-up and memory are
read after a worker has drained the backlog the seed leaves (queued mail, address follows). Labels: **slow** over 200 ms at full size,
**grows** more than three times slower at full size than at a tenth (and over 20 ms, below which the clock decides),
**fine** under 50 ms; between 50 and 200 ms without growth is "over 50 ms". The numbers are for one machine and one
Postgres in memory (`postgres-test`), and compare paths and runs, not servers.

## Postgres against Valkey (`pnpm perf:postgres-valkey`)

Valkey does the instance's work in flight: the queue, the cache, the rate-limit counters and the messages between
containers (decision 0007 point 3). `pnpm perf:postgres-valkey` measures what the same work costs on Postgres, so a
choice of running without Valkey rests on numbers. It runs in the SHADE workspace, on a Postgres and a Valkey of its own
(the test containers' images, started for the run and removed after, so no other check's load lands on them):

```sh
SHADE_TEST_SLOT=8 pnpm perf:postgres-valkey --out <file>     # --no-load, --no-micro, --results <folder>, --keep, --runs 3, --queue-only, --seconds 4, --duration 30s, --scale 1
QUICK=1 SHADE_TEST_SLOT=8 pnpm perf:postgres-valkey          # a smoke run: shorter cases, to check the harness works
```

The measurements run `--runs` times (3) for each commit setting and the tables show the middle value, with the run-to-run
spread underneath. The containers and the Postgres volume are removed when the run ends, fails or is interrupted, unless
`--keep` is given. `--queue-only` with `--results <folder>` of an earlier run repeats only the queue cases and replaces their rows in that folder's files.

| File | What it does |
| --- | --- |
| `pg-valkey.mjs` | The entry: starts the servers and a container, runs the two scripts below, reads the servers' CPU from their containers and prints the tables (Markdown with `--out`). |
| `pg-valkey-variants.ts` | The two sides of every case. Valkey is SHADE's own driver (`apps/api/src/redis/`); Postgres is a prototype that lives only here: a jobs table claimed with `for update skip locked`, an unlogged cache table (`jsonb` or `bytea`), a counter that is one upsert. The queue is also measured as it runs today: a row in the outbox with the change, a relay, then Valkey. |
| `pg-valkey-micro.ts` | The queue (enqueue, claim and complete with 1, 4 and 16 workers, the latency from enqueue to claim), the cache (1 KB and 100 KB, reads and writes), the counters (many keys, one key, connections cut) and the messages, all for Postgres with its defaults and with `synchronous_commit` off. The queue has the Postgres prototype twice: the plain one, and one "as recommended" (a durable enqueue in the change's transaction, the wake-up after the commit, claim and complete as single statements on a worker pool whose connections have `synchronous_commit = off`). |
| `pg-valkey-load.ts` | The load on Postgres: seeds an instance (`seed.ts`), then runs k6's content API alone and beside the same background work on each side, paced and unpaced. |

The prototypes leave out what a product driver would add (a job whose consumer died is not handed out again, no delayed
jobs, no dedupe key, no cache groups), so the Postgres numbers are a little better than a built driver's would be.

## The cost of scoping (`pnpm perf:scoping`)

Before every statement carries its owner and tenant (`set_config(…, true)` at the start of its transaction) and every
table gets a row-level security policy, `pnpm perf:scoping` measures what both would cost, with no code of SHADE
changed. It runs in the SHADE workspace on a Postgres of its own with the test server's settings (in memory, fsync off)
and `pg_stat_statements`, so no other check's statements land on it:

```sh
SHADE_TEST_SLOT=8 pnpm perf:scoping --out <file>      # --runs 5 (passes), --results <folder>, --keep, --reuse (again on kept containers)
BLOCKS=1 PER_BLOCK=50 PAIRS=4 SHADE_TEST_SLOT=8 pnpm perf:scoping --runs 1      # a smoke run
```

It seeds the full-size instance of `pnpm perf`, makes `shade_app` (a role that owns nothing, so row-level security
applies to it) and gives every table a policy that reads the owner and the tenant from two settings, as the planned
policies will. The settings are `shade_app`'s defaults, so an API process connected as `shade_app` passes the policies
without a scoped handle. Then:

- each request's statements, transactions opened and statements on their own, counted with `pg_stat_statements` and
  `pg_stat_database`, and the plan of each read as the owner and as `shade_app`;
- per pass, the statements alone on one connection, in round-robin blocks: a round trip, one row by key, the same with
  the policy, scoped through postgres.js's `begin` and scoped and pipelined on a reserved connection, and five
  statements in a transaction with the owner changed twice;
- per pass, the content API's and the website read model's requests from `pnpm perf`, asked of an API process as the
  owner and one as `shade_app` in turn, so drift lands on both.

The tables end with a projection per request: the policies' cost as measured, plus the handle's from the statements
alone, as the requests read today and with one transaction a request, and again at 0.5 ms a round trip. Before each
pass it notes the busy containers and, on Windows, the Node processes of other worktrees.

| File | What it does |
| --- | --- |
| `scoping.mjs` | The entry: starts the Postgres and a container, runs the steps below and prints the tables (Markdown with `--out`). |
| `scoping.ts` | `prepare` (the seed, the role and the policies), `counts` (statements, transactions and plans per request) and `pass` (the timings). |
