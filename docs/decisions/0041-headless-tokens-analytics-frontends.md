# 0041 — Headless use: data tokens, analytics for other sites, blocks as data, more frontends

**Status: Accepted, amended by [0039](0039-versioned-api.md), [0047](0047-site-as-a-frontend.md)**

**Amended by** [0039](0039-versioned-api.md)'s amendment (the read API is `/api/v1/content`: `/api/v1/public/blocks` and `/api/v1/public/theme.css` → `/api/v1/content/…`) and [0047](0047-site-as-a-frontend.md) (section 2: analytics for other sites is part of the analytics plugin).

Points 3, 4, 5 and 7 of [0032](0032-headless-use.md), which Dimitri chose to build in October 2026, after point 2
([0039](0039-versioned-api.md)). Each is its own PR.

## 1. Data tokens (0032 point 3)
- A new token scope, **data**, with **grants per collection**: `read` or `write`. Other systems use it to manage
  content: `/api/v1/data/collections/<slug>/…` (list, read, create, update, delete, publish, unpublish), described in
  the OpenAPI document.
- The token acts as the user it belongs to, with that user's permissions **and** only what its grants allow:
  `read` allows `collections.<slug>.read`; `write` also create, update, delete and publish. Nothing else (no pages,
  media, users or settings). The same services, checks and audit as editors, with `via: api`.
- Created on the **API tokens** screen by those who may manage tokens, with the collections and their access.

## 2. Analytics for other sites (0032 point 7)
- Admins **register sites** on the analytics screen: a name and the site's address. Each gets a **site key** and a
  script tag to paste into that site: `<script defer src="https://<cms>/api/v1/visitor/analytics/script.js"
  data-site="<key>"></script>`.
- The script sends page views to the same hits endpoint, with the key; a hit is counted only when its `Origin` is
  the registered site's. Still cookieless and privacy-friendly (0012): no identifiers stored, the same daily
  visitor hash.
- The analytics screen shows one site at a time: SHADE's own site or a registered one.

## 3. Blocks as data (0032 point 4)
- `GET /api/v1/public/blocks`: every block type with its fields, variants, defaults and **its props as JSON Schema**
  (from its Zod definition), so another framework can render SHADE's block trees itself.
- `GET /api/v1/public/theme.css`: the theme as CSS variables, the same the Astro site uses.

## 4. More than one frontend (0032 point 5)
- Besides `SITE_URL`, admins add **frontends** in the settings: a name, an origin and optionally a deploy webhook.
- Visitor routes (forms, page views, accounts) accept every listed origin (CORS); publishing calls each frontend's
  webhook as well as the site's own.
- Preview and the visual editor stay with SHADE's own site for now.

## Consequences
- `api_tokens` gets a `grants` column and the scope `data`; new tables `analytics_sites` and `frontends`;
  `analytics_hits` gets a site.
- 0032 points 1 and 6 (packages per framework, switching SHADE's own site off) stay proposed.
