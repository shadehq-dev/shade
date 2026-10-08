# 0004 — Visitors only ever get static files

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
