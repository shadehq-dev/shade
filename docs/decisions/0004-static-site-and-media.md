# 0004 — Visitors only ever get static files

**Status: Accepted, amended by [0014](0014-personal-pages-astro.md), [0032](0032-headless-use.md)**

**Amended by** [0014](0014-personal-pages-astro.md) (server islands and on-demand routes, live only where a plugin needs it) and [0032](0032-headless-use.md) (it holds for SHADE's own site, not for every frontend).

**Since then** (18 October 2026): SHADE's site, its Caddy configuration and Docker targets → the shade-site repository ([0047](0047-site-as-a-frontend.md)).

## Decision
- Pages are prerendered by Astro on publish. Visitors receive HTML, assets and images as files.
- Every image a published page uses is copied into the site build (`/media/...`); visitors never
  request the CMS, so a popular site does not load the backend.
- The public site is served by Caddy (Docker target `static`). The Node server is only used for `/preview`
  (Docker target `preview`, editors only).
- A CDN in the client's own account is optional; the site works without it. The site can also run on its
  own server, since it is just files.

## Consequences
- Load from visitors scales like any static site; publishing triggers one rebuild regardless of traffic.
- Dynamic features (forms, checkout) go to the API's `public` role (0002), never to the admin role.
