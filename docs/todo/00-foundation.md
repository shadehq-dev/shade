# Phase 00 — Foundation: todo

The foundation glue is implemented. Nothing is stubbed in this phase.

- [ ] Copy `.env.example` to `.env` and set `APP_SECRET`.
- [ ] `pnpm install && pnpm dev` — starts Postgres (Docker), the CMS on :3000 and the site on :4321.
- [ ] Check `pnpm typecheck` and `pnpm test` pass.
- [ ] Review `apps/api/src/http/errors.ts` — `ERROR_STATUS` uses 422 for VALIDATION; change to 400 if you prefer.
- [ ] Placeholders to be replaced by later phases (no work now):
  - `packages/core/src/context.ts` — `Actor` placeholder → phase 01.
  - (The Nitro server these referred to was replaced by `apps/api` in phase 08.)
