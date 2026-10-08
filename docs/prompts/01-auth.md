# Phase 01: Auth, roles and admin shell

Read CLAUDE.md and docs/ first. Scaffolding mode: structure and types, not logic.

## Schema (packages/schema)
- `Role` enum: admin, editor, ai
- `User`, `Actor` (id, role, name), `CreateUserInput`, `UpdateUserInput`, `LoginInput`
- `ApiTokenScope` (read, mcp), `CreateApiTokenInput`
- `ACTIONS` const array covering pages, globals, media, theme, settings, users, tokens, audit, deploy — and the `Action` type

## Database (packages/db)
- users (email unique, name, role, passwordHash nullable, active, lastLoginAt, timestamps)
- sessions (id = hashed token, userId, expiresAt, ip, userAgent)
- api_tokens (userId, name, tokenHash unique, prefix, scope, lastUsedAt, expiresAt)
- audit_log (actorId, action, targetType, targetId, summary, meta JSON, via, createdAt) with indexes

## Permissions (packages/core) — implement these, they're configuration
- `ROLE_PERMISSIONS`: admin = everything; editor = content, publishing, media, no users/settings/theme updates; ai = read + drafts only, never publish or delete
- `can(actor, action)` and `assertCan(actor, action)`
- Vitest tests proving the ai role can't publish or delete and editors can't manage users

## Service stubs (packages/core/src/services)
- users.ts: login, logout, resolveSession, resolveApiToken, listUsers, createUser, updateUser (never remove the last admin), changePassword, createApiToken (returns raw token once), revokeApiToken
- audit.ts: recordAudit (implement — it's a single insert), listAudit (stub)
- Recommend a password hashing approach in the JSDoc (argon2id or scrypt) but don't add the dependency.

## CMS wiring
- Route files for auth (login, logout, me), users (list, create, update) and tokens, each thin and calling the stubs
- server/utils/auth.ts: session cookie name and options, actorFromSession, actorFromApiToken
- `definePublicHandler` for token-authenticated read routes
- scripts/create-admin.ts: argument parsing and flow described in comments, stubbed

## Admin UI shells
- Login page (UForm with LoginInput schema, submit handler as TODO)
- Dashboard layout sidebar: Pages, Media, Globals, Theme, Users, Settings — each item hidden by `can()`
- `useSession()` and `useCan()` composables (typed, logic TODO where it touches the API)
- Auth route middleware
- Users page shell: UTable columns defined, actions as TODOs
- Settings and account page shells

## Done when
- Everything typechecks, permission tests pass
- docs/todo/01-auth.md lists every stub in implementation order
