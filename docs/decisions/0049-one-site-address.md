# 0049 — One place for the site's address, and the API's configuration

**Status: Accepted, amended by [0059](0059-website-editing-is-an-official-plugin.md)** (October 2026). Step 7 of the architecture cleanup (shade-docs: content/4.project/1.roadmap.md),
after the review of October 2026 (`docs/architecture-review-2026-10.md`).

**Amended by** [0059](0059-website-editing-is-an-official-plugin.md): the Site URL stays in core (emails, CORS and visitor accounts need it); the Preview address and the deploy webhook are settings of the website plugin.

## Context
The site's address was set in three places:
- `SITE_URL` on the API: the only browser origin the visitor routes accept (CORS), the origin visitor sign-in
  trusts, the site the admin may frame (its /preview), the account page in visitor emails.
- The **Site URL** setting in the CMS: canonical links, the sitemap, `hreflang`, robots, preview links, analytics'
  own-host check.
- `SITE_URL` again on the site build: Astro's `site` (asset and island URLs).

They had to agree, and nothing made them. The site build warned when its own two differed; the API's could differ
without a word, and then forms or sign-in failed only on the live site. The other frontends (decision 0041) were
already stored in the database, with their origins read from there.

Separately, `create-admin` read `DATABASE_URL` from `process.env` itself, past `apps/api/src/config.ts`, which
says it is the only place that reads the environment.

## Decision
1. **The Site URL setting is the site's address**, the one place for it. Editors with Settings access see and change
   it; everything else reads it:
   - The API reads its origin from the setting (`Runtime.siteOrigin()`), at most every 10 seconds, so a change made
     on the admin role reaches the public role's processes too. CORS on the visitor routes, visitor sign-in's
     trusted origins (Better Auth takes them as a function), the admin's Content-Security-Policy (`frame-src`) and
     the link in a confirmation email resent by an editor use it.
   - The `shade()` Astro integration takes Astro's `site` from the CMS (`GET /api/v1/content/site`) unless the site
     sets `site` itself; a build fails when the CMS cannot be reached, as it would anyway.
   - `SITE_URL` is no longer read. The API says so at start when it is set.
2. **The visitor-URL check moves to start-up.** Visitor email links and the sign-in cookie belong to
   `SHADE_VISITOR_URL` (else `PUBLIC_URL`); the API warns at start, on the roles that serve visitors, when its host
   is not the site's.
3. **`create-admin` reads `DATABASE_URL` through `config.ts`** (`readDatabaseUrl`), checked as the API checks it.
   The sandbox still passes the system's own variables (PATH and the like) to workerd: that is not configuration.
4. **The other variable names stay.** Each names a different address: `PUBLIC_URL` is the address editors use for
   the admin and API; `SHADE_API_URL` is where a site's build reaches the API (inside the platform, often
   `http://shade-api:4000`); `SHADE_VISITOR_URL` is where visitors' browsers reach the visitor routes;
   `VISITOR_API_URL` is where the site's Caddy forwards them (the API's public role, inside the platform). Renaming
   them would break every deployment's settings for no gain; `.env.example` and the deployment guide say which is
   which.

## Consequences
- A new instance accepts visitors' browsers only once the Site URL setting is the site's real address; the
  deployment guide sets it right after the first admin.
- A change of the setting reaches CORS and sign-in within 10 seconds, without a restart, and Astro's `site` with
  the next build.
- Changing the setting needs `settings.update`, as adding a frontend (another accepted origin) already did.
- `apps/site/src/lib/site-url.ts` (the mismatch warning) is gone: there is nothing left to mismatch.
- Step 8 (the site as a frontend of its own) builds on this: the site reads its address from the CMS like any
  frontend.
