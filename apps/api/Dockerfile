# SHADE: the API (apps/api), which also serves the admin screens' built files (decision 0003). Build from the
# repository root:
#   docker build -f apps/api/Dockerfile -t shade .
#
# One image, four roles (SHADE_API_ROLE):
#   admin   the team: admin screens, the team's API, site-build read API, MCP, uploads   (one container)
#   public  visitor-facing routes: account API, plugin routes, webhooks, read-token content (one or more containers)
#   worker  schedules, the queue and processes; answers health checks only               (one container)
#   all     all three in one process (development, small sites, self-hosting): the default when it is not set.
#
# Debian slim, not Alpine: workerd, the sandbox for untrusted plugins (decision 0011), needs glibc.
# The base is pinned to a digest, so every build of a version is the same image (decision 0004); to take Node's
# patches, look up the tag's digest (`docker buildx imagetools inspect node:26-trixie-slim`) and update both lines.

FROM node:26-trixie-slim@sha256:e6bedef217677b276c591795e169840edd9096dbf13f29df8ef8d1856b8820bc AS build
WORKDIR /repo
# Only what the two builds need, the five workspace packages they use: the API, the admin, core (shade/, with the plugin
# SDK inside it) and packages/svg. A package that is not copied is not installed (the filter below), and test/scripts/dockerfile.test.ts
# fails if this stage starts copying more (packages/ beyond svg, starters/, e2e/).
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .pnpmfile.cjs tsconfig.base.json LICENSE NOTICE ./
COPY scripts/install-guard.mjs scripts/
COPY apps/api apps/api
COPY apps/admin apps/admin
COPY shade shade
COPY packages/svg packages/svg
COPY deploy/server deploy/server
COPY docs/releases/operator-steps.json docs/releases/operator-steps.json
# Node 26's image has no corepack: pnpm comes from npm, at the version in package.json's `packageManager`. hadolint
# cannot see that version through `$(…)`, so DL3016 (pin versions in npm) is off for this line only.
# hadolint ignore=DL3016
RUN npm install -g --no-audit --no-fund "$(node -p "require('./package.json').packageManager")"  && pnpm install --frozen-lockfile --filter "@shadestack/api..." --filter "@shadestack/admin..."
# The admin screens → apps/admin/.output/public (static files); the API → apps/api/dist (one bundle, plus the
# console commands). sharp and workerd are native: they stay outside the bundle and are installed for this platform
# in /out/app, at the versions the repository uses.
RUN pnpm --filter @shadestack/admin build \
 && pnpm --filter @shadestack/api build \
 && mkdir -p /out/app \
 && cp -r apps/api/dist/. /out/app/ \
 && cp -r apps/admin/.output/public /out/app/admin \
 && SHARP=$(node -p "require('./apps/api/node_modules/sharp/package.json').version") \
 && WORKERD=$(node -p "require('./apps/api/node_modules/workerd/package.json').version") \
 && printf '{"private":true,"type":"module","dependencies":{"sharp":"%s","workerd":"%s"}}\n' "$SHARP" "$WORKERD" > /out/app/package.json \
 && npm install --prefix /out/app --omit=dev --no-audit --no-fund

FROM node:26-trixie-slim@sha256:e6bedef217677b276c591795e169840edd9096dbf13f29df8ef8d1856b8820bc AS runtime
# The PostgreSQL client tools the built-in backups run (`pg_dump`, decision 0007 point 9): the major version of the database
# the deployment template runs (18). `pg_dump` refuses a server newer than itself, and Debian trixie carries 17, so the
# client comes from PostgreSQL's own apt repository (apt.postgresql.org), whose signing key is checked against its
# published fingerprint. Build with --build-arg POSTGRES_CLIENT_MAJOR=17 for a database of another major version.
ARG POSTGRES_CLIENT_MAJOR=18
# bash with pipefail, so a failing step before a pipe fails the build (hadolint DL4006).
SHELL ["/bin/bash", "-o", "pipefail", "-c"]
# workerd will not start without the system's CA certificates, which slim leaves out. The base's own packages get
# Debian's security fixes released since the digest above (decision 0018: Trivy fails the image on fixable ones).
# npm and yarn come with the Node image (corepack too before Node 25) but nothing runs them here (the build stage
# installed every package), so they go, with the advisories of the packages they bundle.
# Debian's package versions are not pinned (hadolint DL3008): a pinned version disappears from the mirrors once Debian
# replaces it with a security fix, and the digest above with `apt-get upgrade` already fixes what a build installs.
# hadolint ignore=DL3008
RUN apt-get update \
 && apt-get upgrade -y --no-install-recommends \
 && apt-get install -y --no-install-recommends ca-certificates curl gnupg \
 && curl -fsSL https://www.postgresql.org/media/keys/ACCC4CF8.asc -o /tmp/pgdg.asc \
 && test "$(gpg --show-keys --with-colons /tmp/pgdg.asc | awk -F: '/^fpr:/ { print $10; exit }')" = B97B0AFCAA1A47F044F244A07FCC7D46ACCC4CF8 \
 && install -D -m 644 /tmp/pgdg.asc /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc \
 && echo 'deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt trixie-pgdg main' > /etc/apt/sources.list.d/pgdg.list \
 && apt-get update \
 && apt-get install -y --no-install-recommends "postgresql-client-${POSTGRES_CLIENT_MAJOR}" \
 && apt-get purge -y --auto-remove curl gnupg \
 && rm -f /tmp/pgdg.asc \
 && rm -rf /var/lib/apt/lists/* \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /opt/yarn-* \
 && rm -f /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg
WORKDIR /app
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=4000 \
    ADMIN_DIST=/app/admin \
    MIGRATIONS_DIR=/app/migrations \
    OPERATOR_STEPS_FILE=/app/releases/operator-steps.json \
    LOCALES_DIR=/app/locales \
    MODULE_PACKAGES_DIR=/app/data/module-packages \
    STORAGE_LOCAL_ROOT=/app/data/uploads \
    NODE_OPTIONS=--max-old-space-size=192

# server.mjs, console/ (create-admin, restore, maintenance), admin/ (the admin screens), node_modules/ (sharp, workerd).
COPY --from=build /out/app ./
# The release-build marker (apps/api/src/config.ts reads it beside the server or one folder up): baked into every image,
# so a release build refuses the development-only variables (SHADE_DEV_MODULES, SHADE_TEST_ENTITIES) whatever the
# environment says. Running from the repository (pnpm dev, the tests) has no marker, and they work there.
RUN printf '{"release":true}\n' > release-build.json
COPY --from=build /repo/shade/kernel/db/migrations ./migrations
COPY --from=build /repo/docs/releases/operator-steps.json ./releases/operator-steps.json
COPY --from=build /repo/shade/locales ./locales
# The server's compose files and the `shade` script: `shade install` and `shade update` take them from the image.
COPY --from=build /repo/deploy/server ./deploy

# Uploaded media (local storage driver). Mount a persistent volume here.
# The instance's generated secrets (SHADE_SECRETS_DIR), one folder per volume of deploy/compose.yml (`app`, `owner`,
# `backup`, `backup-role`, `database`), each of which takes its folder's owner and mode on first use: SHADE's user writes them, its
# group (which Redis joins) may enter, nobody else.
RUN mkdir -p /app/data/uploads /app/secrets/app /app/secrets/owner /app/secrets/backup /app/secrets/backup-role /app/secrets/database \
 && chown -R node:node /app/data /app/secrets \
 && chmod 750 /app/secrets /app/secrets/app /app/secrets/owner /app/secrets/backup /app/secrets/backup-role /app/secrets/database
VOLUME ["/app/data"]

# By name, as the smoke test checks (scripts/deploy-smoke.mjs); node is uid 1000 in the Node images, the uid the
# deployment template's tmpfs mounts use, so hadolint's note on a user by name (DL3066) is off here.
# hadolint ignore=DL3066
USER node
EXPOSE 4000
# Slim has no wget or curl: Node asks, on SHADE_HEALTH_PORT when the container has one (the own-server template: its port 4000
# opens only once ready), else on 4000. /health is the readiness answer (decision 0004 point 13): 200 only when Postgres and Redis
# answer, the image's migrations are applied and the container is not stopping; /health/live only says the process runs.
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.SHADE_HEALTH_PORT || 4000) + '/health').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "server.mjs"]
