# 0007 — A Go backend was tried and rejected

**Status: Rejected** (the Go backend; the TypeScript backend of 0001 stands).

**Since then** (18 October 2026): `packages/core` → `shade/` ([0009](0009-feature-folders.md)).

Confirms [0001](0001-typescript-backend.md).

## Context
In phase 11 the backend was ported to Go (`backend/`: stdlib `net/http`, pgx + sqlc + goose, JSON Schema exported
from the Zod contract), for lower memory per instance and a single static binary. The scaffold was merged
(PR #4) and auth was implemented in it before the switch was reconsidered.

## Decision
Return to the TypeScript backend of phases 00–10. Phase 11 was reverted as a whole; the Go scaffold stays in
git history for reference (merge `0d9a00e` and its revert). The Go auth implementation was not kept.

## Reasons
- **The owner must be able to maintain it.** Dimitri writes and maintains the business logic; a backend in a
  language he is not fluent in works against that and against the takeover rule in CLAUDE.md.
- **The gain was small.** ~50–60 MB RSS per instance (measured in 0001); visitors never reach the backend (0004).
- **The cost was real.** Two toolchains, a TS → JSON Schema → Go contract pipeline, and validation that JSON Schema
  cannot express (Zod transforms such as trimming and lowercasing emails) re-implemented by hand in Go.

## Kept from the attempt
- The auth design (argon2id with a dummy hash for timing-safe login, last-admin guard under row locks, a fresh
  session issued in the same transaction after a password change) was carried over to `packages/core`.

## Revisit when
Only under the conditions in 0001, and only with a maintainer fluent in the target language.
