# 0014 — Personal pages with Astro server islands and on-demand routes

Amends [0004](0004-static-site-and-media.md): static by default, live only where a plugin needs it.

## Context
Some sectors need pages that differ per visitor: "my bookings", order history, member-only content, checkout.
0004 made the site static on purpose. A second framework for dynamic sites was considered; it would mean
writing and maintaining every block, including every plugin's blocks, twice.

## Decision
The site stays one Astro app, with three ways a page can render:
1. **Static** — built on publish, served as files. The default.
2. **Static with server islands** — a personal part of a public page carries `server:defer` and is rendered on
   the server when the page loads, with the visitor's cookies; a placeholder shows meanwhile.
3. **On demand** — the whole route renders per request (`export const prerender = false`), for account pages,
   checkout and member-only pages.

- Block definitions can be marked **personal**; the site renders them as server islands automatically and the
  visual editor shows their placeholder. A block is written once and works in all three modes.
- No second framework for client sites.

## Deployment
- The site's Node server (today only `/preview`) also serves islands and on-demand routes for visitors.
- Caddy serves files as now and forwards `/_server-islands/*` and the on-demand routes to the Node server.
- A fixed `ASTRO_KEY` is set: Astro otherwise generates a new key per build to encrypt island props, and SHADE
  rebuilds the static files on publish without restarting the Node server.
- A site without personal features stays pure files; the live server is only needed once a plugin with personal
  blocks or account pages is switched on.

## Consequences
- Visitor sessions live on the site's Node server and the visitor routes, never on the editors' side.
- Live parts are not cached like static files; their load on the server grows with visitors who are logged in.

## Revisit when
A client needs something that is really an application rather than a website.

Sources: https://docs.astro.build/en/guides/on-demand-rendering/,
https://docs.astro.build/en/guides/server-islands/
