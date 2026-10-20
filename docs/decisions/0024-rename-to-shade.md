# 0024 — The project is renamed SHADE

**Status: Accepted, amended by [0074](0074-names-shadehq-and-shadestack.md)**

**Amended by** [0074](0074-names-shadehq-and-shadestack.md) (the package scope `@shadecms` became `@shadestack`, the core
package `@shadestack/core`; the GitHub organisation `shadecms` became `shadehq-dev`).

## Context
The product had another name until October 2026, when Dimitri renamed it to SHADE (Self-Hosted Adaptive Data Engine); later
that month the full name became *Self-Hostable* Adaptive Data Engine.
No instance was in production yet, so the rename is a clean break: no fallbacks for old names.

## Decision
- **Product name** in the admin, emails, docs and README: SHADE.
- **Packages**: scope `@shadecms`; the core package `@shadecms/shade`.
- **Code**: `Shade*` (`ShadeError`, `ShadePlugin`, `createShadeClient`, `useShade`, …).
- **Environment variables**: `SHADE_*` (`SHADE_API_ROLE`, `SHADE_API_URL`, `SHADE_API_TOKEN`,
  `SHADE_VISITOR_URL`, `SHADE_MEDIA_BASE_URL`, `SHADE_TEST_*`), and the site's build secret `shade_api_token`.
- **Runtime names**, all renamed:
  - cookies `shade.*` (editors), `shade_visitor.*` (visitors), `shade_admin_locale`;
  - browser storage `shade-cart`, `shade-checkout-attempt`, the `shade:cart` event;
  - block CSS classes `.shade-*`, `data-shade-form`, meta tags `shade-visitor-api` and `shade-preview`, and
    the preview bridge's `source: 'shade'`;
  - key derivation: the vault's HKDF salt `shade` and purposes `shade:secrets` / `shade:plugin-settings`, and
    the visitor-auth key `shade:visitor-auth:`;
  - the Caddyfiles' default hosts `shade-api` and `shade-preview`; local and CI Postgres `shade:shade@…/shade`.
  - the API token prefix `vsl_` → `shd_` (renamed later, after the feature reference found it); older tokens are
    refused and must be created again.
- **Repository and folders**: Dimitri renamed the GitHub repository to `shadecms/shade` and the checkout
  folder himself; the package folder became `shade/` in a follow-up PR, with every path through it.
- **Not renamed**: `docs/archive/` stays as it was written.

## Consequences
- An instance or database made before the rename would lose:
  - all sign-ins (editors and visitors);
  - admin language choices and visitors' carts;
  - its plugin secrets: the vault keys changed, so secrets saved before the rename no longer decrypt.
    Enter them again.
  - its client CSS, if that targets the old CSS classes.
  Its Coolify variables also need the `SHADE_` names.
- Local development: docker-compose now creates user and database `shade`. An existing `postgres-data` volume
  keeps `shade`. Either recreate the volume (`docker compose down -v`, which deletes local data) or point
  `DATABASE_URL` at the old credentials.
