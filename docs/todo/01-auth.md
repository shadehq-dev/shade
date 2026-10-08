# Phase 01 — Auth, roles and admin shell: todo

Implemented already: `ROLE_PERMISSIONS`, `can`, `assertCan` (+ tests), `recordAudit`, all route files,
`server/utils/auth.ts` glue, `definePublicHandler`, `useCan`, the auth middleware.

## 0. Before you start
- [x] First migration generated: `packages/db/migrations/0000_*.sql` (all tables of phases 01–10). Nothing is
      deployed yet, so you may still delete it and regenerate after reviewing the schema.
- [ ] **Your local database still has the tables of the reverted Go backend.** Reset it once, then migrate:
      `docker compose down -v && docker compose up -d --wait postgres && pnpm db:migrate` (deletes local data only).
- [ ] Review `ACTIONS` (`packages/schema/src/actions.ts`) and `ROLE_PERMISSIONS` (`packages/core/src/permissions.ts`).
      Current choices: editors cannot read settings; ai cannot read settings, upload media, or trigger deploys.
- Integration tests: `createTestDatabase()` from `@shadecms/db/testing` gives each test a fresh migrated database;
  they skip unless `SHADE_TEST_DATABASE_URL=postgres://shade:shade@localhost:5432/shade` is set (CI sets it).

## 1. Crypto — done
- [x] `packages/core/src/crypto.ts`: scrypt `hashPassword` / `verifyPassword` (parameters read from the hash, bounded),
      `getDummyHash`, `generateToken`, `hashToken`; tests in `crypto.test.ts`

## 2. Users service — done
- [x] `packages/core/src/services/users.ts`: every function; shared helpers in `services/_shared.ts`
      (pagination, timestamps, uuid check, ILIKE escaping, unique-violation check)
- [x] `changePassword` opens a fresh session for the caller in the same transaction and returns it
- [x] `apps/api/scripts/create-admin.ts`: no-echo prompt, or `--password-stdin` (no `--password` flag: it would
      leak into shell history)
- [x] Integration tests (`services/users.test.ts`): timing-safe login, sliding expiry, last-admin guard (also
      concurrent), password changes, token scopes and expiry, ai role transitions, listing and audit

## 3. Audit — done
- [x] `listAudit`

## 4. API
- [ ] `apps/api/src/routes/admin/auth.ts` — rate limiting on login (phase 08, `http/protection.ts`)
- [x] `apps/api/src/routes/admin/auth.ts` — re-issue the caller's session after a password change

## 5. Admin UI — done
- [x] `composables/useSession.ts` (redirect only to same-origin paths), `pages/login.vue`, `pages/account.vue`
- [x] `pages/users.vue` with `components/user/UserFormModal.vue` and `UserPasswordModal.vue`;
      `utils/api-error.ts` (API error messages, form field errors, relative times)
