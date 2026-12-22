# The deployment template (`deploy/`)

Where this part of SHADE lives and which tests cover it. Keep it true in the same pull request as the files it
describes.

How an instance runs from SHADE's one image (decision 0004; its hardening in decision 0018). `compose.yml` is the split
template: Postgres, Redis and the `admin`, `public` and `worker` container roles. `compose.small.yml` is the small
profile: one `all` container beside Postgres and Redis, with no scratch database for the restore rehearsal. Both files
explain their settings in their opening comments; the API's side is in [`apps/api/README.md`](../apps/api/README.md).

## Pinning the image by digest

Both templates take an optional `SHADE_IMAGE_DIGEST` beside `SHADE_IMAGE`: set it to the image's digest (`sha256:…`,
without the `@`, from `docker buildx imagetools inspect <image>`) and every SHADE container runs `image@sha256:…`, so a
tag pushed again changes nothing until the digest does. Empty (the default) runs the tag as it is, which is what a
development build wants. On the server profile (`deploy/server/`, `shade install`) there is no such variable: put the
pinned reference in `SHADE_IMAGE` in `/etc/shade/.env` instead (`ghcr.io/shadehq-dev/shade:<version>@sha256:…`).

## Secrets generated on the first start (decision 0004 point 17)

- `secrets`, a one-shot container of the same image (`node console/generate-secrets.mjs`), runs before every other
  container and writes what is neither set nor there yet, one file each, named as the variable, into five volumes by
  who reads them (`apps/api/src/instance-secrets.ts`): `secrets` (`APP_SECRET`, `SHADE_DB_PASSWORD`, `REDIS_PASSWORD`:
  every API container, Postgres and Redis), `secrets-owner` (`SHADE_DB_OWNER_PASSWORD`: the admin and Postgres),
  `secrets-backup` (`SHADE_BACKUP_KEY`, `REHEARSAL_POSTGRES_PASSWORD`: the admin, the worker and the rehearsal's
  Postgres), `secrets-backup-role` (`SHADE_DB_BACKUP_PASSWORD`: the worker and Postgres, which so never sees the backup
  key) and `secrets-database` (`POSTGRES_PASSWORD`: Postgres only). It prints
  names, never values, removes what a stopped run left aside, and warns when it generates a database's password, which
  a database that already holds data would refuse. A variable set in the environment wins over its file.
- Each volume takes its folder of the image's `/app/secrets` (`app`, `owner`, `backup`, `backup-role`, `database`; owner `node`, uid and gid
  1000, mode 750); the files are 400, Redis's password 440, each synced to disk before and after it is linked in.
  Postgres and the rehearsal's Postgres read theirs as root in their `entrypoint`, before the image's own drops to its
  user; Redis joins group 1000 (`group_add`) to read its own. The API containers mount their volumes read-only with
  `SHADE_SECRETS_DIR=/app/secrets` and load only what their role reads (`SHADE_API_ROLE`: the backup key in `admin`,
  `worker` and `all`); their connection addresses carry no password: the API adds the generated one.
  `SHADE_BACKUP_REHEARSAL_DATABASE_URL` keeps the template's address unless set.
- The owner confirms a kept copy of `APP_SECRET` and `SHADE_BACKUP_KEY` (`POST /api/backups/kept-copy`, admins in person,
  audited; `shade/modules/backups/backups/server/kept-secrets.ts`). The doctor's `kept-copy` check warns until then.
- Where backups go and the bucket's keys are in `secrets-backup` too, in `backup-target.json`, once an operator runs
  `node console/backup-target.mjs set` in the admin container (`apps/api/src/backup-target.ts`): so the admin mounts
  that volume writable, and every other container reads it. The public role reads no `SHADE_BACKUP_*` at all, so on
  Coolify, which gives every container every variable, `public` starts with none of them and never holds the bucket's
  keys. The template leaves `SHADE_BACKUP_S3_REGION` and `SHADE_BACKUP_S3_FORCE_PATH_STYLE` empty unless set, so their
  defaults never shadow the file.
- The server profile (`deploy/server/`, `shade install`) keeps writing its own secret files on the host instead.

## The database's roles (decision 0007 point 9)

- Postgres's first start runs `10-shade-roles.sh` (the `postgres` service's config): it makes `shade`, which owns the
  database and every table, `shade_app`, which owns nothing and runs SHADE's code under row-level security, and
  `shade_backup` (BYPASSRLS, read only), then sets the owner's default privileges so every table a migration adds is
  the running role's to read and write and the backup role's to read. The SQL is `databaseRolesSql`
  (`shade/kernel/db/roles.ts`); the tests hold every template's copy to it.
- `DATABASE_URL` is `shade_app` in every container; `DATABASE_OWNER_URL` (`shade`) reaches only the admin, which
  migrates, and `DATABASE_BACKUP_URL` (`shade_backup`) only the worker, which backs up (both in the small profile's one
  container). The API refuses to start as a superuser, a BYPASSRLS role or a role that owns a table.
- The roles are made only on a fresh volume: a database made before them needs a new one (see the self-hosting guide).

## The owner's account on the first visit (decision 0004 point 18)

- With no team member yet, the `admin` (or `all`) container prints one line at start: the admin's address with
  `/create-owner`, and a one-time code that works once, for an hour (`printOwnerSetupCode`,
  `apps/api/src/bootstrap/start.ts`). Opening that address and entering the code creates the owner. A restart prints a
  new code and leaves the earlier ones working until their hour is up (each admin container prints its own). The guard is decision 0009 point 2's (`shade/modules/team/team/README.md`).
- The page answers only to requests addressed to `SHADE_DASH_URL`'s host (else `SHADE_API_URL`'s), read from the
  `Host` header: a filter, not the guard (the code is). The proxy in front must pass that header through; Coolify's and the server profile's do. Otherwise, or for a script, `create-admin` still makes the
  first admin.

## Limits and start-up (decision 0004 points 3, 13.4 and 15.10)

- Postgres and every API container role: `mem_limit: 512m`, `cpus: 1`, `pids_limit: 256` (the shared `x-api` block).
  The small profile's `all` container: 768 MB.
- Redis (Valkey): `--maxmemory 64mb` with `noeviction`, the container capped at 128 MB. The volumes have no size limit:
  disk quotas are the host's.
- `stop_grace_period` on every API container, over `SHADE_DRAIN_DELAY_MS` (3 seconds) plus `SHADE_STOP_GRACE_MS`: 130
  seconds on `admin` (and `all`, the small profile's), whose deadline is 120 seconds for uploads, 40 seconds on `public`
  and `worker` (30 seconds); `restart: unless-stopped`, which also starts a container again after a restart the admin
  asked for.
- The own-server template (`deploy/server`) sets `SHADE_HEALTH_PORT=4001` on `admin`, `public` and the small profile's
  `all`: the image's health check asks that port and the proxy's port, 4000, opens only once the container is ready.
  Coolify's template leaves it unset: its `router` retries a read that reaches no container, and answers "starting" while none is up.
- `public` and `worker` wait for the admin's health (`depends_on: admin: condition: service_healthy`); on a host that
  starts them differently they wait for the migrations themselves (`apps/api/README.md`).
- Rolling updates: Docker Compose recreates each service's containers on `up`, and Coolify, as far as its documentation
  goes, does not roll a Docker Compose resource, so an update there is a restart of seconds. Rolling updates need more
  than one `public` behind the proxy, or separate resources per container role (the docs' *Run SHADE*).

## The small-server budget (decision 0004 point 10)

For a server of 1–2 vCPU and 2 GB RAM:

| Process | Approx. memory |
| --- | --- |
| The host's own tools (on Coolify: its app, proxy, Postgres and Redis) | from a few MB (plain Docker) to 0.5–1 GB (Coolify) |
| Postgres for the instance | 100–250 MB |
| Redis for the instance | `maxmemory` 64 MB, the container capped at 128 MB; its use to be measured |
| API `admin` and `public`, or one `all` | ~85 MB each; 77–81 MB measured for the bundle; cap with `NODE_OPTIONS=--max-old-space-size` |
| API `worker` | to be measured; at least as an `admin` process, plus its processes' heaps, at most `SHADE_PROCESSES_MEMORY_MB` together (192 by default); SHADE's server code takes about 30 MB of each process's heap |
| Each untrusted plugin's workerd process | heap capped at `SANDBOX_MEMORY_MB` (128 by default) (decision 0011) |
| Site `static` (Caddy) | ~20 MB |
| Site build on publish | 300–800 MB for a minute; can run in CI instead |

The bundled API measured ~85 MB RSS after 1,500 requests (a Go equivalent: ~20–30 MB); the standalone bundle's working
set measured 77 MB idle and 81 MB under load (private memory 39 and 76 MB; the earlier one-app Nuxt build 47 and 88 MB
private).

## The server profile and its proxy (`deploy/server/`, `shade install`)

`deploy/server/compose.yml` and `compose.small.yml` are what `shade install` copies into `/etc/shade` for a server
without Coolify; `deploy/server/shade` is the script that runs them (shade-docs: content/2.run/2.own-server.md).
`deploy/install.sh` is the one-line bootstrap for a bare Ubuntu or Debian server: it installs Docker when missing,
installs the `shade` script from the image and runs `shade install`.
Coolify keeps deploying `deploy/compose.yml`, which has a `router` of its own instead: the same Caddy image and the same routes (`behindProxyCaddyfile` in `apps/api/src/deploy/caddy.ts`, copied into the template's `CADDYFILE` variable, which the router writes to its tmpfs at start, so it stays read-only), HTTP only, behind Coolify's proxy, which holds the domain and the certificate. The template needs no domain on `admin` or `public`, no path, no port and no "strip prefixes" setting. The router has no admin cookie stickiness (that needs two admin containers, which a Coolify resource does not run).

- The proxy is Caddy (the `proxy` profile), pinned by version and digest, as its own user (uid 1001, never SHADE's
  1000) with every capability dropped, a read-only filesystem and no Docker socket. It listens on 8080 and 8443 and the
  compose file publishes 80, 443 and 443/udp: the only ports of the server.
- Its configuration is `/etc/shade/caddy/Caddyfile` (the folder is mounted read-only as Caddy's `/etc/caddy`, so an editor's
  save is seen), written by `apps/api/src/deploy/caddy.ts` from the routes in `apps/api/src/deploy/routes.ts`. `shade
  update` writes `Caddyfile.new`, validates it, and only then moves it into place. `Caddyfile.local` is the operator's,
  created with a comment line and never written. Certificates and the ACME account are in `/etc/shade/caddy-data` (Caddy's uid, mode 700).
- Caddy's admin API is a unix socket in a tmpfs of its own container (`/run/caddy/admin.sock`): no port, no volume,
  no other container. `shade update` reloads the new Caddyfile through the socket.
- `shade doctor` checks the proxy (`--proxy caddy:8443`, `apps/api/src/deploy/proxy-checks.ts`): certificates, every
  domain, `/health`, and that Caddy's admin port 2019 (and Traefik's API and dashboard, for Coolify's proxy) is out of reach.
- `shade update` (`deploy/server/shade`, `roll_service`) updates each SHADE role, and the small profile's `shade`,
  without a gap: `docker compose up -d --no-deps --no-recreate --scale <role>=2 <role>` starts a second container on the
  new image beside the old one (the proxy finds both through Docker's DNS), and once that one is healthy the old one is
  stopped, with the container's own grace period, and removed; two seconds later the next role starts (Docker reuses the
  removed container's address and Caddy looks upstreams up every second). A container counts as current when Compose's
  config hash and its image id both match, so a tag pushed or built again is replaced too; a current one is left alone.
  Containers an earlier update left are dealt with first: stopped ones are removed, and of two running ones the current
  one is kept (none current: recreated in place). Before it doubles a container it reads `MemAvailable` (`SHADE_MEMINFO`
  names another file, for tests) and wants the container's memory limit free (512 MB without one); with less, or with
  the figure unreadable, it warns and recreates the container in place. A new container that does not get healthy, or
  has restarted (checked before the old one is stopped), is removed (also on HUP, INT or TERM) and the old one keeps
  serving. Of two running ones the current one is kept only once it is healthy; its restart count is not checked there,
  since it has been serving and a restart last week says nothing about now. Postgres, Redis and Caddy are named before
  the update starts when their settings changed (`changed_services`, `restart_cost`), restarted after SHADE's containers
  (so after the new dash container migrated: a release whose migrations need a newer Postgres must say so), Caddy at the very
  end; when Caddy is among them the old Caddy is not reloaded with the new Caddyfile, the recreated one reads it.
  `shade install` starts Caddy after every other container is healthy. It also enables Docker at boot when it isn't,
  sets `ufw` up with SSH allowed when no firewall is active, asks on a terminal for the flags it was not given (the
  API domain, the email, the backup target, and the first admin's email, name and password, the password hidden),
  makes the first admin from `SHADE_ADMIN_EMAIL`/`SHADE_ADMIN_NAME`/`SHADE_ADMIN_PASSWORD` when it is not run on a
  terminal (the password over stdin only), prints the one-time
  create-owner link from the admin's log when no admin was made, and sets the backup target after start when
  `--backup-url` was given (the bucket's keys from `SHADE_BACKUP_S3_ACCESS_KEY_ID`/`SHADE_BACKUP_S3_SECRET_ACCESS_KEY`,
  the secret over stdin only).
- `shade site add --domain <domain> --image <site image>` adds the site's container to `compose.override.yml` (while
  that is still the untouched placeholder), writes the site's domain into `.env`, validates the regenerated Caddyfile
  before it replaces the live one, starts the site and reloads Caddy.
- A release marked `needsMaintenance` in `docs/releases/operator-steps.json` is refused before anything changes
  unless `shade update --maintenance` is given. The marks are read by running the image (`node -p`, `marked_releases`, with
  `--pull never`: an image on this server). A mark counts when any running container's image does not carry it: the
  new image's marks are set against the images the running containers were made from (`running_image_ids`,
  `crossed_marks`), never against the tag, which may name the new image already (`shade:local` built again, a moving
  tag); the tag is used only when no container runs. Marks that cannot be read, of either image, ask for the flag too.
  With the flag it switches maintenance on through the running admin (`node console/maintenance.mjs on`), stops the
  worker (it would run old code against the new schema; it is recreated in its turn, `public` keeps serving),
  recreates every role in place (no second container beside the old code), and switches maintenance off after `.env`
  names the new image and every role runs it; it is always off at the end, even if it was on before. If that last step
  fails it warns, still replaces the script, says how to switch it off by hand and exits 1. When an update stops
  halfway, maintenance stays on and the message names the roll-forward command with the flag.
- Tests: `test/scripts/server-script.test.ts` (the script's order of steps, against a stand-in `docker`),
  `apps/api/test/deploy/` (the Caddyfile against the real routes and the docs' example),
  `apps/api/test/console/install.test.ts` and `test/scripts/deploy-template.test.ts` (the hardening).

## Tests

- `test/scripts/deploy-template.test.ts` holds both files' settings (a worker always there, the limits, the hardening).
- `pnpm deploy:smoke` (`scripts/deploy-smoke.mjs`, `--small` for the small profile; `test/scripts/deploy-smoke.test.ts`)
  starts the template exactly as an instance would before a release. Stopping a container under load is
  covered by the update-check below (decision 0004 point 13.4).
- `pnpm deploy:update-check --image <image>` (`scripts/deploy-update-check.mjs`, the report in
  `scripts/deploy-update-check/report.mjs`; `--small` for the small profile; `--scenario two-public` (which implies `--expect-zero`) leaves the update out: it scales `public` to two
  containers and, under the probe, stops the first, starts a new one beside the second and stops the second, which
  must fail nothing (`--expect-zero`); `test/scripts/deploy-update-check*`) shows
  what `shade update` does to requests on a server of your own. It starts a Docker host of its own (`docker:dind`,
  privileged, nothing of yours mounted), installs the server profile in it with the real `shade install` and Pebble as
  the ACME server, builds a second image that is the first with one label, and sends about 20 requests a second
  through Caddy while `shade update` moves to it: the public content API, the dash's page and one of its scripts, a
  POST to the site's error endpoint, one stream when a signed-in team member can open one without a plugin, and a 20 MB
  upload started when the new dash container starts (paced by `--upload-seconds`, 40 by default, to outlast its
  start-up), so it is running when the old one is told to stop; the report gives the real time between the two. It
  reports per route the failed requests (by status or error) and the
  longest time without an answer, the stream's reconnects, and whether the upload finished; `--json` prints it as data.
  With no threshold it only reports; `--expect-zero` is the pass mark for a zero-downtime update and fails on any failed
  request, a gap or reconnect over two seconds, or an upload that did not finish, and `--max-failed`, `--max-gap`,
  `--max-reconnect` (seconds), `--require-upload` and `--require-stream` set them one by one. Core alone has no stream that opens without a plugin (the presence stream needs an entry of a collection), so the stream is skipped here: `--expect-zero` says so in the report and the JSON (`streamSkipped`), and `--require-stream` makes it a failure. The first seconds (`--settle`) are not counted, the next ones (`--baseline`) must be clean or the run stops with exit 2 ("probe not clean"), the rate is at least 8 a second, and local errors (a timeout, no free port or file) are listed apart from the server's. An upload that did not start before the dash container's restart, or a restart the update's output never showed, fails the run. The admin's password and the read token are
  made for the run and never printed; `--no-upload` leaves the upload out, which holds the old dash container up until it ends and so adds to the dash container's gap; and the Docker host is removed with its volumes at the end (`--keep` leaves it).
