# SHADE API (+ the admin SPA). Build from the repository root:
#   docker build -f apps/api/Dockerfile -t shade-api .
#
# One image, two roles in production (SHADE_API_ROLE):
#   admin   editors, admin SPA, site-build read API, MCP, uploads        (one container)
#   public  visitor-facing module routes: forms, checkout, webhooks      (one or more containers)
# `all` runs both in one process (development, small sites).

FROM node:22-alpine AS build
WORKDIR /repo
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile
# Admin SPA → apps/cms/.output/public; API → apps/api/dist/*.mjs (one bundled file per entry).
RUN pnpm --filter @shadecms/cms build \
 && pnpm --filter @shadecms/api build \
 && mkdir -p /out/modules \
 && for dir in modules/*/; do name=$(basename "$dir"); \
      if [ -d "$dir/migrations" ]; then mkdir -p "/out/modules/$name" && cp -r "$dir/migrations" "/out/modules/$name/"; fi; \
    done
# sharp (images) has a native binary per platform, so it is not bundled: install the exact version from the
# lockfile for this image's platform (linux musl) into /out/native.
RUN mkdir -p /out/native && cd /out/native \
 && npm init -y >/dev/null \
 && npm install --omit=dev --no-audit --no-fund "sharp@$(node -p "require('/repo/apps/api/node_modules/sharp/package.json').version")"

FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=4000 \
    SHADE_API_ROLE=admin \
    ADMIN_DIST=/app/admin \
    MIGRATIONS_DIR=/app/migrations \
    STORAGE_LOCAL_ROOT=/app/data/uploads \
    NODE_OPTIONS=--max-old-space-size=192

# The bundle contains every dependency except sharp (native, see above).
COPY --from=build /repo/apps/api/dist ./dist
COPY --from=build /out/native/node_modules ./node_modules
COPY --from=build /repo/apps/cms/.output/public ./admin
COPY --from=build /repo/shade/platform/db/migrations ./migrations
# Module migrations (resolved per module; see docs/todo/07-modules.md).
COPY --from=build /out/modules ./modules

# Uploaded media (local storage driver). Mount a persistent volume here.
RUN mkdir -p /app/data/uploads && chown -R node:node /app/data
VOLUME ["/app/data"]

USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s \
  CMD wget -qO- http://127.0.0.1:4000/health || exit 1
CMD ["node", "dist/server.mjs"]
