# 0014 — Personal pages with Astro server islands and on-demand routes

**Status: Accepted, amended by [0060](0060-typed-node-tree.md)**

**Amended by** [0060](0060-typed-node-tree.md) (islands become an explicit node type in the new editor's tree; personal content still renders on the server).

**Since then** (18 October 2026): `/api/visitor/*` → `/api/v1/visitor/*`, sign-in at `/api/v1/visitor/auth/*` ([0039](0039-versioned-api.md)); `PersonalBlock.astro` and `LiveDataBlock.astro` → `@shadecms/astro` (`packages/astro/src/blocks`); the site's Caddy configuration → the shade-site repository; `docs/deployment.md` → shade-docs.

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

## Implemented (October 2026)
- A block definition with `personal: true` renders through `PersonalBlock.astro` with `server:defer` on the site. Static pages keep a placeholder, and the site's Node server renders the block per request. In the editor's preview it renders at once, as for a visitor who is not signed in.
- The island asks the API who the visitor is (`/api/visitor/auth/get-session`, decision 0016), forwarding their cookie, and passes them as `context.visitor`. Its answer is never cached.
- The first personal block is core's **Account** block: a greeting and a link to /account, or an invitation to sign in.
- Deployment: Caddy proxies `/_server-islands/*` to the Node server and `/api/visitor/*` to the API, so the visitor cookie belongs to the site's domain. `ASTRO_KEY` is fixed. See docs/deployment.md.
- On-demand routes (whole pages per request) wait for a plugin that needs one (checkout, member pages), and so do
  plugins' personal blocks (order history, "my bookings").
- **Live data blocks** (October 2026): a List or Cards block with *Always up to date* renders as a server island
  too (`LiveDataBlock.astro`), with the items of the moment from the API; the same for everyone, cached for a
  minute. So data that changes without a publish (stock, prices, new posts) is current without rebuilding.

