-- The Via enum's value `admin` renamed to `dash` in place (decision 0004 point 6: until 0.1.0 no instance is live,
-- so the rename keeps no alias, no stored name and converts no rows). The dash app took the name in #653; the team
-- role `admin` (TeamRole, the `role` enum) is a person role and keeps its name. Postgres renames the value in the
-- type's own catalog entry, so the audit log's `via` rows are not rewritten. Written by hand over what
-- `db:generate` produced (a drop and recreate of the type, which would rewrite the column): a rename of an enum
-- value is `ALTER TYPE … RENAME VALUE`, which drizzle-kit does not emit.
ALTER TYPE "public"."via" RENAME VALUE 'admin' TO 'dash';
