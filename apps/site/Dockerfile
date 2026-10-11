# SHADE site. Build from the repository root. Two targets from one build:
#
#   static  — the public website: Caddy serving the generated files (pages, assets, copied media).
#             docker build -f apps/site/Dockerfile --target static \
#               --build-arg SHADE_API_URL=https://cms.example.com --build-arg SITE_URL=https://www.example.com \
#               --secret id=shade_api_token,env=SHADE_API_TOKEN -t shade-site .
#
#   preview — editors only: the Node server for /preview (drafts). Needs SHADE_API_URL and
#             SHADE_API_TOKEN at runtime.  … --target preview -t shade-preview .
#
#   runner  — one image for every client (decision 0017): the code without content. On start and on every publish
#             (the CMS's deploy webhook → POST :8081/rebuild?token=…) it builds the site from the client's CMS
#             and serves it with Caddy on :8080, the site's Node server (islands, /preview) next to it.
#             Runtime variables: SHADE_API_URL, SHADE_API_TOKEN, SITE_URL, SHADE_VISITOR_URL, ASTRO_KEY,
#             SITE_REBUILD_TOKEN, VISITOR_API_URL. A volume on /app/apps/site/builds keeps the last build across
#             restarts.   … --target runner -t shade-site-runner .
#
# The static and preview builds fetch every published page from the CMS, so it must be reachable from the builder.

FROM node:22-alpine AS build
WORKDIR /repo
RUN corepack enable
ARG SHADE_API_URL
ARG SHADE_MEDIA_BASE_URL
ARG SITE_URL
ARG SHADE_VISITOR_URL
# Encrypts the props of personal blocks (server islands, decision 0014). Must be the same for every build and the
# running Node server: the static site is rebuilt on publish while the server keeps running. `npx astro create-key`.
ARG ASTRO_KEY
ENV SHADE_API_URL=$SHADE_API_URL \
    SHADE_MEDIA_BASE_URL=$SHADE_MEDIA_BASE_URL \
    SHADE_VISITOR_URL=$SHADE_VISITOR_URL \
    SITE_URL=$SITE_URL \
    ASTRO_KEY=$ASTRO_KEY
COPY . .
RUN pnpm install --frozen-lockfile
# The token is mounted as a BuildKit secret so it never ends up in an image layer.
RUN --mount=type=secret,id=shade_api_token,env=SHADE_API_TOKEN \
    pnpm --filter @shadecms/site build
RUN pnpm --filter @shadecms/site deploy --prod --legacy /prod/site \
 && cp -r apps/site/dist /prod/site/dist

FROM caddy:2-alpine AS static
COPY apps/site/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /repo/apps/site/dist/client /srv
EXPOSE 8080

FROM node:22-alpine AS preview
WORKDIR /app
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=4321 \
    NODE_OPTIONS=--max-old-space-size=128
COPY --from=build /prod/site ./
USER node
EXPOSE 4321
CMD ["node", "dist/server/entry.mjs"]

FROM node:22-alpine AS runner
WORKDIR /app
# Caddy from its official image, the same as the static target's.
COPY --from=caddy:2-alpine /usr/bin/caddy /usr/bin/caddy
RUN corepack enable
ENV NODE_ENV=production     NODE_OPTIONS=--max-old-space-size=384     SITE_DIR=/app/apps/site
# The whole workspace with its dependencies: the runner builds the site itself, again and again.
COPY . .
# builds/ exists in the image, owned by node: a new volume mounted there takes that over (otherwise Docker creates
# the mount point owned by root, and the runner can't write its builds).
RUN pnpm install --frozen-lockfile --prod=false && mkdir -p /app/apps/site/builds && chown -R node:node /app/apps/site
VOLUME ["/app/apps/site/builds"]
USER node
EXPOSE 8080 8081
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:8081/health || exit 1
CMD ["node", "apps/site/runner/runner.mjs"]
