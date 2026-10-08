# SHADE admin: the admin screens and the API in one Nuxt app. Build from the repository root:
#   docker build -f apps/admin/Dockerfile -t shade-admin .
#
# One image, two roles in production (SHADE_API_ROLE):
#   admin   editors, admin screens, site-build read API, MCP, uploads     (one container)
#   public  visitor-facing module routes: forms, checkout, webhooks       (one or more containers)
# `all` runs both in one process (development, small sites).

FROM node:22-alpine AS build
WORKDIR /repo
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile
# Nuxt server + admin screens → apps/admin/.output (Nitro copies the server's runtime dependencies, including
# sharp's native binary for this platform, into .output/server/node_modules); CLI tools → .output/server/cli.
RUN pnpm --filter @shadecms/admin build \
 && mkdir -p /out/modules \
 && for dir in modules/*/; do name=$(basename "$dir"); \
      if [ -d "$dir/migrations" ]; then mkdir -p "/out/modules/$name" && cp -r "$dir/migrations" "/out/modules/$name/"; fi; \
    done

FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=4000 \
    SHADE_API_ROLE=admin \
    MIGRATIONS_DIR=/app/migrations \
    MODULES_DIR=/app/modules \
    STORAGE_LOCAL_ROOT=/app/data/uploads \
    NODE_OPTIONS=--max-old-space-size=192

COPY --from=build /repo/apps/admin/.output ./.output
COPY --from=build /repo/shade/platform/db/migrations ./migrations
# Module migrations: MODULES_DIR/<name>/migrations (module manifests give paths relative to their folder).
COPY --from=build /out/modules ./modules

# Uploaded media (local storage driver). Mount a persistent volume here.
RUN mkdir -p /app/data/uploads && chown -R node:node /app/data
VOLUME ["/app/data"]

USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s \
  CMD wget -qO- http://127.0.0.1:4000/health || exit 1
CMD ["node", ".output/server/index.mjs"]
