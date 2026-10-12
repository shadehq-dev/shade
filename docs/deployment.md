# Deployment (Coolify)

Each client gets their own server ([decision 0005](decisions/0005-one-server-per-client.md)) running
[Coolify](https://coolify.io): one Postgres database, the API (which also serves the admin), the static
site, and the preview server. No shared infrastructure between clients.

```
 ┌───────────────────────── client's server (Coolify) ─────────────────────────┐
 │ cms.example.com      → shade-admin (role admin)   admin SPA, /api, MCP, /uploads│
 │ cms.example.com/api/visitor/* (visitor routes)                               │
 │                      → shade-admin (role public)  forms, checkout, webhooks    │
 │ www.example.com      → shade-site (target static)  Caddy, files only         │
 │ preview.example.com  → shade-site (target preview) Node, /preview, editors   │
 │ Postgres                                                                      │
 └──────────────────────────────────────────────────────────────────────────────┘
```

Small sites can skip the separate public container: run one API container with `SHADE_API_ROLE=all`.

## 1. Project and database

1. **Projects → New**, named after the client.
2. **New resource → Database → PostgreSQL 16**. Keep the internal connection URL.
3. Enable scheduled backups (to storage the client owns).

## 2. API (+ admin)

1. **New resource → Application** from this repository. Build pack **Dockerfile**, location `apps/admin/Dockerfile`, base directory `/`.
2. Port `4000`. Domain `https://cms.example.com`.
3. **Storage**: persistent volume at `/app/data` (uploaded media).
4. **Environment variables** (see `.env.example` for all):

   | Variable | Value |
   | --- | --- |
   | `SHADE_API_ROLE` | `admin` (or `all` for small sites) |
   | `DATABASE_URL` | internal Postgres URL |
   | `APP_SECRET` | `openssl rand -base64 48` — keep it stable (sessions, preview links) |
   | `PUBLIC_URL` | `https://cms.example.com` |
   | `SITE_URL` | `https://www.example.com` |
   | `SHADE_VISITOR_URL` | `https://www.example.com`, the same as the site's (visitor email links point here) |
   | `MIGRATE_ON_START` | `true` |
   | `STORAGE_DRIVER` | `local` (or `s3` + `STORAGE_S3_*` and `STORAGE_PUBLIC_BASE_URL`; examples per provider in `.env.example`) |

5. Deploy, then check `https://cms.example.com/health`.
6. Create the first admin from the container terminal: `node .output/server/cli/create-admin.mjs --email … --name …` (prompts for the password; or pipe it in with `--password-stdin`).

## 3. Public role (visitor-facing routes)

Only needed when plugins expose public routes (forms, appointments, commerce) and you want visitor traffic
isolated from editors ([decision 0002](decisions/0002-standalone-api.md)).

1. A second application from the same repository and Dockerfile.
2. `SHADE_API_ROLE=public`, same `DATABASE_URL`, `APP_SECRET`, `PUBLIC_URL`, `SITE_URL`; no volume
   (it never touches uploads). `MIGRATE_ON_START=false`.
3. Route `https://cms.example.com/api/visitor/*` to this application in Coolify (path-based routing), or
   give it its own domain (e.g. `https://api.example.com`) and point the site's forms there.
4. Scale with replicas if a campaign or sale needs it.

## 4. Configure the CMS for the site

1. Sign in. **Users**: create `Site build` (role editor, no password). **API tokens**: a **read** token for it.
2. **Settings**: site name, site URL, language.

## 5. Site (static) and preview

1. **Static site**: application from the same repository, Dockerfile `apps/site/Dockerfile`, **build target
   `static`**, port `8080`, domain `https://www.example.com`. Build variables: `SHADE_API_URL`
   (`https://cms.example.com`), `SITE_URL`, `SHADE_API_TOKEN` (the read token; prefer a build secret).
2. **Preview**: same Dockerfile, **build target `preview`**, port `4321`, domain `https://preview.example.com`.
   Runtime variables `SHADE_API_URL` and `SHADE_API_TOKEN`. Only editors use it (inside the admin).
3. Publish at least the home page (the page with an empty address; a new instance has no pages), then deploy the static
   site once.

**Or: one site container that builds itself** (Dockerfile target `runner`, decision 0017). The same image for
every client: the code without content. On start, and on every publish, it builds the site from the client's CMS
into a fresh folder and switches to it in one step. Caddy serves it on `:8080`, and the site's Node server
(islands, `/preview`) runs next to it, so this one container replaces both the static site and the preview.
- Runtime variables:
  - `SHADE_API_URL`, `SHADE_API_TOKEN` (the read token), `SITE_URL`;
  - `SHADE_VISITOR_URL` (`https://www.example.com`), `VISITOR_API_URL`;
  - `ASTRO_KEY`;
  - `SITE_REBUILD_TOKEN` (`openssl rand -hex 24`).
- CMS **Settings → Deployment → Deploy webhook URL**: `http://<site container>:8081/rebuild?token=<SITE_REBUILD_TOKEN>`.
  Port 8081 stays internal; `GET :8081/health` reports the last build.
- A volume on `/app/apps/site/builds` keeps the current build (and one before it) across restarts, so the site is
  served at once while the next build runs. Use a named volume (Coolify's default): it takes over the folder's
  owner from the image. A bind mount to a host folder must be writable by uid 1000.
- Builds run one at a time; publishes during a build give one more build after it. A failed build keeps the
  previous site online.

**Visitors' personal parts and routes** (decision 0014). The static site's Caddy sends two paths on, so visitors
only ever talk to `www.example.com`. That matters for visitor accounts: their cookie must belong to the site.
- `/_server-islands/*` → the site's Node server (`SITE_SERVER_URL`, default `http://shade-preview:4321`). It
  renders personal blocks, such as the Account block, per visitor. Without it they keep their empty placeholder.
- `/api/visitor/*` → the API's public role (`VISITOR_API_URL`, default `http://shade-api:4000`). Build the site
  with `SHADE_VISITOR_URL=https://www.example.com`, so forms and the account page post to the site's own domain.
- Set the same `ASTRO_KEY` (`npx astro create-key`) as a build variable of both the static site and the Node
  server. It encrypts what personal blocks receive. The static site is rebuilt on every publish while the
  server keeps running, so a key that changed per build would break them.

The static site contains every image its pages use (copied during the build), so it never calls the CMS.

## 6. Publishing → deploy

1. Static site application → **Webhooks → Deploy webhook**; copy the URL (it contains a token — a secret).
2. CMS **Settings → Deployment → Deploy webhook URL**: paste and save.
3. Publishing triggers one rebuild after a 30-second quiet period, however many pages were published.

## Scaling and small servers

- **Memory**: see the budget in [decision 0005](decisions/0005-one-server-per-client.md). The images set
  `NODE_OPTIONS=--max-old-space-size` (192 MB for the API, 128 MB for preview); adjust per server.
- **Site builds** are the largest memory spike. On a very small server, build the site in CI
  (GitHub Actions) and deploy only the static image.
- **Heavy traffic**: the site is static files; put a CDN in the client's own account in front of
  `www.example.com` if needed (optional — the site works without it), or move the site to its own server.
- **Visitor-facing load** (forms, checkout) goes to the `public` role (`/api/visitor/*`): add replicas.

## Updating and handover

- Push to the tracked branch or **Redeploy**. The API applies new migrations on start.
- Redeploy the site after an update that changes blocks.
- A developer taking over needs: repository access, the Coolify server, `APP_SECRET`, and the database backups.
