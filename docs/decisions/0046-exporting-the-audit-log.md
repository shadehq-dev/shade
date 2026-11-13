# 0046 — Exporting the audit log

**Status: Accepted** (11 November 2026; proposed the same day). Built (11 November 2026). Builds on [0006](0006-accounts-roles-and-permissions.md)
(signing in again before a sensitive action), [0018](0018-privacy-and-the-european-market.md) (personal data, erasure
and point 4's retention), [0019](0019-errors-alerts-and-security-testing.md) (security signals and the emails to every
admin), [0033](0033-logs-traces-and-metrics.md) (logs and traces over OTLP) and follows the pattern of
[0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) point 10 (an admin download after signing in again, audited and emailed). It
amends 0003 point 10.5 (the IP address in its audit entry) in the pull request that builds it.

## Context
The audit log is the record of who did what on an instance. Today it can only be read, not taken out:

- One table, `audit_log` (`shade/features/audit/server/audit.sql.ts`): `id`, `actor_id` (null for visitors, the system
  and a removed account), `actor_name` (the name at the time), `actor_plugin`, `action`, `target_type`, `target_id`,
  `summary` (English), `meta` (JSON, "never secrets"), `via` and `created_at`.
- `GET /api/audit` (`apps/api/src/routes/api.ts`, `apps/api/src/http/controllers/team.ts`) calls `listAudit`
  (`shade/features/audit/server/audit.ts`): permission `audit.read`, session only, at most 100 entries a page.
  Filters (`AuditQuery`, `shade/features/audit/shared/audit.ts`): `actorId`, `action`, `targetType`, `targetId`, `via`,
  `search` on the summary, and `from`/`to` as whole days in UTC, both inclusive.
- The audit screen (`shade/features/audit/admin/pages/audit.vue`) offers search, Person, Action, Through and the two
  days; `e2e/tests/audit.spec.ts` covers them. It has no download.
- Editors have no audit log (`shade/kernel/permissions.ts`), no plugin may hold an `audit.` action, and `audit.read` is
  in the MCP's forbidden actions.
- Personal data in entries: team members' names; `team.login` and `team.login-failed` keep the IP only as a keyed hash
  (`meta.ipHash`, `shade/features/team/server/auth.ts`, `team.ts`); a failed sign-in keeps the address that was tried
  (`meta.email`), typed by anyone on the internet; summaries quote titles editors typed.
- Erasing a person (`erasePersonalData`, `shade/features/privacy/server/privacy.ts`) does not touch the audit log: it
  is registered as kept, with a reason (`shade/features/team/server/kept-data.ts`). Entries of a removed account keep
  the name, not the account.
- Retention (`shade/features/retention/server/retention.ts`): the kind `audit-log`, 730 days by default, at least 180,
  purged hourly by `purgeAuditLog`. It is in the *SHADE* group of the Data retention card.
- 0033 sends log lines over OTLP when an operator sets an exporter. Those lines may carry no personal data (point 6),
  and a send that fails is dropped. Nothing sends audit entries anywhere.

Admins ask for a copy for their own records, for an auditor, or for a security tool (a SIEM). Today that takes a
database query on the server.

## Decision
1. **An Export action on the audit screen**, for team members allowed the new action `audit.export`. Only the admin
   role has it; it cannot be given to a custom role or a token, and it joins `audit.read` in the MCP's forbidden
   actions. The route is session only and the service calls `assertInPerson`.
2. **The screen's filters, nothing new.** The export takes the same `AuditQuery` as `listAudit` (Person, Action,
   Through, search and the days), without `page`, `perPage` and `order`. The days are required; the dialog fills in the
   screen's current ones, or the last 30 days. Entries come oldest first, in one stable order (`created_at`, `id`).
3. **Two formats.**
   - **CSV** for people and spreadsheets: UTF-8 with a byte order mark, commas, quoting per RFC 4180, one header row.
   - **NDJSON** for tools: one JSON object per line, the `AuditEntry` shape as `GET /api/audit` gives it.
   - The fields, in this order: `id`, `createdAt` (ISO 8601, UTC), `actorId`, `actorName`, `actorPlugin`, `via`,
     `action`, `targetType`, `targetId`, `summary`, `meta`. In CSV, `meta` is one column of JSON text.
4. **CSV cells are made safe.** A cell that starts with `=`, `+`, `-`, `@`, a tab or a carriage return gets a leading
   `'`, so a spreadsheet shows it as text and runs no formula. NDJSON is left as stored.
5. **Sign in again first**, as 0003 point 10.2: the password and a second factor (`confirmIdentity`), a ticket for five
   minutes, used once, for this one export with these filters.
6. **The export is audited and seen.** Each export writes `audit.export` (format, filters, how many entries, the
   file's SHA-256) and is emailed to every active admin, as 0003 point 10.5. The entry keeps the IP as a keyed hash
   (`ipHash`), like a sign-in, never in clear; 0003 point 10's `backups.download` entry does the same (the amendment).
7. **A hash, not a signature.** The admin shows the file's SHA-256 when it is done, and the same value is in the audit
   entry and the email. An auditor can check the file they got is the one that was exported. A signature from the
   same server would prove no more than the entry does (see *Rejected alternatives*).
8. **Limits.** At most 366 days per export, read in pages by keyset and streamed, so no export holds the log in
   memory. One export at a time per instance, at most ten a day. An export that stops part way counts. The last line
   of an NDJSON file and the last row of a CSV file are not a marker: the count in the audit entry is how to tell the
   file is whole.
9. **Personal data goes as stored.** The export is a copy of the record, made by an admin of the business that keeps
   it: names, `meta.email` of failed sign-ins and hashed IPs stay. The dialog says so: "This file holds personal data.
   Keep it as carefully as the audit log, and delete it when you no longer need it." Hashed IPs stay hashes; the key
   never leaves the server.
10. **Erasure and retention are unchanged.** Erasing a person still keeps their audit entries (0018), so an export
    after an erase holds what the screen shows. The file's own lifetime is the business's: SHADE cannot reach a copy
    once it is downloaded, which the docs page on erasure says. Retention purges the log as before; an export never
    keeps an entry longer inside SHADE, and offers no day before the oldest one kept.
11. **No stream in this record.** Sending audit entries to an outside system as they happen is left to a later
    decision (see *Rejected alternatives* and question 5). 0033's OTLP logs stay free of personal data and are not
    the audit log.

## Rejected alternatives
- **Sending audit entries over 0033's OTLP logs.** Logs are best effort: a failed send is dropped, and nothing tells a
  missing line from a quiet hour. The audit log is the record, written in the same transaction as the change. Entries
  hold names and addresses, which 0033 point 6 keeps out of every log line on purpose.
- **A token that reads `/api/audit` for a SIEM, now.** The audit log is session only, and a token that reads it is a
  standing way to read who did what without signing in again. Worth its own record, with a token kind for it.
- **Signing the file with a key of the instance.** There is no such key for files, and a signature made on the same
  server only says the server made it. What an auditor needs is that the file was not changed after export: the hash
  in the audit entry and the email gives that. Proving the log itself was never changed in the database (a hash chain)
  is a separate question.
- **Leaving names out, or replacing them with ids.** An audit log without names does not answer "who did it", which
  is what the auditor asks. A business that sends the file further can remove columns itself.
- **XLSX or PDF.** A dependency each, and CSV opens in every spreadsheet.
- **Exporting everything, with no day range.** The log may hold two years or more; a range keeps each file sized and
  each export easy to audit.

## Threat model
| Threat | Mitigation | Test |
| --- | --- | --- |
| A stolen admin session exports the log | Signing in again with the password and a second factor; a five-minute ticket for one export | `shade/test/features/team/server/audit-export.test.ts` (second factor, password, ticket used once, a full session) |
| An admin takes the log unseen | Every export audited with its hash and filters, and emailed to every active admin | `shade/test/features/team/server/audit-export.test.ts` (the entry) |
| CSV formula injection: a name, title or tried address starting with `=`, `+`, `-` or `@` runs in a spreadsheet | Such cells start with `'` in CSV | `shade/test/features/audit/server/export.test.ts` |
| A token, a plugin or the MCP exporting | Session only and `assertInPerson`; `audit.` forbidden to plugins; `audit.export` in the MCP's forbidden actions | `shade/test/features/team/server/audit-export.test.ts`; `apps/api/test/sweep/access-table.ts` |
| An editor or a custom role exporting | `audit.export` only on the admin role and not givable to custom roles | `shade/test/features/team/server/audit-export.test.ts`; `apps/api/test/sweep/access-table.ts` |
| An IP address in clear in a file | IPs are stored only as keyed hashes; the key stays on the server | `shade/test/features/team/server/team.test.ts` (sign-in IP only hashed) |
| A file changed before it reaches the auditor | SHA-256 shown, audited and emailed | `shade/test/features/team/server/audit-export.test.ts`; `apps/api/test/http/controllers/team.audit-export.test.ts`; `e2e/tests/audit-export.spec.ts` |
| Exports used to load the database | Keyset pages, 366 days at most, one at a time, ten a day | `shade/test/features/team/server/audit-export.test.ts`; `shade/test/features/audit/server/export.test.ts` |
| A cut-off file taken as whole | The entry count in the audit entry and the email | `shade/test/features/team/server/audit-export.test.ts` (the count is the whole file's) |

## Consequences
- An admin can hand an auditor or a SIEM import a file without a database query on the server.
- One new action and audit entry (`audit.export`), one new email, two formats and a CSV writer with the cell rule.
- Copies of personal data leave SHADE. Retention and erasure cannot follow them; the dialog and the docs say so.
- The audit screen's filters become part of a file format: changing them changes what exports can ask for.
- A live feed for a SIEM is still missing; a business that needs one waits for the later record.

## Answered (11 November 2026)
Dimitri accepted every proposed answer on 11 November 2026.

1. Sign in again for an export, as for a backup? [Yes: the file holds every team member's actions and tried
   addresses.]
2. Email every admin on each export, or only audit it? [Email too, as 0003 point 10: an export nobody expected is noticed the
   same day.]
3. The limits: 366 days per file, one at a time, ten a day? [Yes.]
4. Keep names and `meta.email` in the file, with a warning, rather than offer a version without them? [Keep them; an
   audit without names answers nothing.]
5. A stream to a SIEM: a later record with a read-only token kind that pulls new entries by cursor, or never? [A later
   record, pull not push, after this export is built.]
6. Should the log itself get a hash chain, so an auditor can tell no entry was changed in the database? [Not now; a
   record of its own if an auditor asks for it.]

### Delayed or declined, and why
- Delayed: a stream to a SIEM. A later decision, a read-only token pulling new entries by cursor, after this export is built.
- Delayed: a hash chain on the audit log. Its own decision if an auditor asks; the export's SHA-256 covers the file only.
- Declined: an export without names and addresses. An audit without names answers nothing; the screen warns instead.

## As built (11 November 2026)

Every point, in one pull request, with 0003 point 10's amendment. No migration: the limits are in Redis, the record in the audit
log. Where the code is: `shade/features/audit/README.md`. Choices the record did not settle:

1. **Where it lives.** The file (`writeAuditExport`, the CSV and NDJSON writers) is the audit part's
   (`shade/features/audit/server/export.ts`); the service that signs in again, limits and emails is the team's
   (`shade/features/team/server/audit-export.ts`), beside `/api/audit`'s controller, because the audit part is the
   lowest in its layer and may use neither the team nor email. `listAudit` and the export share one filter
   (`screenFilter`), so the screen and the file cannot drift apart.
2. **Routes.** `GET /api/audit/export/factors` (the admin's second factors and the first day the log holds),
   `POST /api/audit/export/options` (a passkey challenge), `POST /api/audit/export/confirm` (the password, the second
   factor, the format and the filters: a ticket) and `POST /api/audit/export` (the ticket: the file), all session only.
   The ticket is bound to the admin, the session, the format and the filters; the export takes only the ticket, so the
   filters are the ones confirmed.
3. **One snapshot, read twice.** The hash and the count must be in the audit entry and the email (points 6 to 8),
   which 0003 point 10's pattern writes before the first byte. So the export opens a read-only transaction in `repeatable read`,
   reads the file once to count its entries and hash it (keeping nothing), writes the audit entry and the emails, then
   streams the same file from the same snapshot, its hash checked again at the end (a mismatch ends the stream with an
   error). The count in the entry is the whole file's, and the export's own entry is never in its file. The transaction
   holds one connection while the file streams; one export runs at a time.
4. **Saved as it streams, the hash shown.** The dialog posts a form with the ticket, so the browser saves the file as it
   streams and never holds it in memory. Before the first byte the server keeps the file's name, count, size and SHA-256
   for that ticket for five minutes; the dialog asks for them (`POST /api/audit/export/result`, the same admin and
   session only) and shows the count and the hash, to compare with the saved file by hand (`sha256sum`,
   `Get-FileHash`). The answer still carries `x-shade-sha256` and `x-shade-entries` for API callers.
5. **The days in the dialog.** The screen's days, or the last 30 when the screen has none (one given alone is
   completed: today as the last, or 30 days back as the first). Days are UTC, as the screen's. The first day offered
   is the oldest entry the log still holds (point 10's "no day before the oldest one kept"), from `earliestAuditDay`.
6. **The file.** Named `audit-log-<from>-to-<to>.csv` or `.ndjson`. CSV lines end in CRLF, as RFC 4180 has them; a
   null field is an empty cell; `meta` is one cell of JSON. NDJSON lines end in LF and hold the fields in the record's
   order. `createdAt` is ISO 8601 to the millisecond, as `GET /api/audit` gives it.
7. **Keyset pages** of 500 entries, the cursor's time kept as Postgres's text, so entries in the same microsecond are
   neither skipped nor repeated.
8. **The audit entry**: `audit.export`, target type `audit_log`, no target id; meta `format`, `query` (the filters),
   `entries`, `bytes`, `sha256` and `ipHash`. The summary names the count, the format and the days.
9. **Limits** as 0003 point 10's: a lease `audit.export` (renewed while it streams, given back when the stream ends, fails or
   the browser stops reading), a counter of ten in 24 hours counted at the start, and tries at signing in again limited
   to 5 in 15 minutes per admin, every try counted.
10. **The email** goes to every active admin in their own language, with the format, the days, the count and the
    SHA-256, and says the file holds personal data. The export is refused (CONFLICT) until email is set up, and the
    dialog says so.
11. **0003 point 10's amendment**: its point 5 no longer says every audit entry keeps a hashed IP; `backups.download` keeps it
    as `ipHash`, as it already did, like a sign-in.

## History
- 11 November 2026: proposed.
- 11 November 2026: accepted by Dimitri.
- 11 November 2026: built.
- 12 November 2026: refused until email is set up, so every admin is always told (Dimitri's review of the As built choices).
- 12 November 2026: saved as it streams instead of fetched and checked in the browser; the dialog shows the server's SHA-256 and count (Dimitri's review of the As built choices).
