# Personal data per person

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

What [Personal data per person](https://docs.shadehq.dev/guide/people-and-security/privacy) in the docs is made of in the code, and its tests.

## Code

- **Permissions** (decision 0019 point 1.3): `shared/permissions.ts` declares the privacy module’s action `private.read`,
  a shared gate any module showing personal data checks (`defineModulePermissions`), gathered in
  `shade/exports/permissions.ts`.
- Service: `shade/features/privacy/server/privacy.ts`: `registerPersonalData` (front door `server/index.ts`),
  `findPersonalData`, `exportOwnPersonalData`, `erasePersonalData`. Schemas in `shared/privacy.ts` (`PersonQuery`).
- Sources: every part registers what it keeps in its own `server/kept-data.ts`, loaded by its service (cleanup step
  5), so privacy reads no other part's table: email (`email-log`; `email-suppressions` in `suppressions.ts`), errors
  (`error-log`, `security-records`), notify (`notifications`), team (`editor-account`,
  `audit-log`, which also finds the audit log's failed sign-ins, `team.login-failed`, by the address tried), accounts (`account-roles`, `account-account`), the module manager (`plugin-backups`), webhooks
  (`webhook-deliveries`) and search (`search-index`, derived data that lists and erases nothing of its own); modules
  through their manifest's `personalData`; the client's programs (`programs`, `shade/modules/programs/programs/server/kept-data.ts`,
  through the host).
- Data kept by account id: `registerAccountData({ key, label, find(db, ids), erase(db, ids) })`, found and erased by
  the accounts with the address (`registerAccountDirectory`, the accounts part's, in `shade/modules/accounts/accounts/server/account-table.ts`:
  `idsOf(db, email)`, `existing(db, ids)`), before the sources by address, so the accounts can still be found. Deleting an account calls
  `eraseAccountData(db, ids)` first (`deleteAccount`, and Better Auth's `user.deleteAccount.beforeDelete` when a user
  deletes their own, before Better Auth deletes anything): an erase that fails stops the delete with the account
  whole. `erasePersonalData` erases the source that deletes the accounts (`accounts: true`, accounts' `account-account`)
  after every other one, so a module's rows that refer to an account are erased by its own source, not by the
  cascade; one that fails partway records `privacy.erase` with what went and the source that failed (`failed`), its summary saying no personal data was deleted when the first source failed. The sources today are kv's `plugin-kv` (`shade/modules/kv/kv/server/manifest.ts`: a module's keys for an account, `forAccount`, `personal: 'account'`; [kv](https://docs.shadehq.dev/developers/kv)) and the services' `services-accounts` (`services/server/kept-data.ts`).
- Modules: the manifest's `personalData` field (`shade/kernel/modules/define.ts`):
  `[{ key, label, tables?, find(ctx, email, accountIds, contactIds), erase?(ctx, email, accountIds, contactIds), keepReason? }]`
  (erase, keepReason or both: with both, what `find` still returns after the erase is counted as kept). The loader
  prefixes keys with the module name. `email` is lowercase; compare with `lower(column)`. `accountIds` are the ids of
  the accounts with the address, read once before anything is erased (the services' source asks by them);
  `contactIds` the person's contacts (decision 0002 point 24: the contact of the address and those linked to its
  accounts, `registerContactDirectory`, the contacts part's), for tables with a `contactReference`. A table referring
  to accounts or contacts (`registerAccountTable`, `registerContactTable`) must be in the `tables` of a source that
  erases, or the module does not load (`server/manifest.ts`). The contacts are erased after every other source and
  before the accounts (`contacts: true`; `shade/modules/contacts/contacts/README.md`).
- API: `POST /api/privacy/find` and `POST /api/privacy/erase` with `{ email }`
  (`apps/api/src/http/controllers/privacy.ts`); `GET /api/v1/account/data` for the visitor
  (`apps/api/src/routes/account.ts`, `http/controllers/privacy.ts`), with the button on the account page (shade-frontend's `packages/render/src/account.ts`, `downloadData`).
- Admin: `shade/features/privacy/admin/pages/privacy.vue`.
- Addresses inside stored JSON (events, webhook and channel deliveries, module backups): `mentionsAddress(column, email)`
  (`server/mentions.ts`) finds a whole address in any string value or object key. It scans the column's JSON text for
  the address first (`~*`) and walks the values and keys only of the rows that hold it, so a look-up no longer walks
  every row (about 15 seconds over 140,000 rows, measured 2 December 2026).
- Fields marked `personal` in a collection's or a record entity's declaration (RS5a): the personal-data index (RS5g,
  the kernel's `shade/kernel/personal-data/`, the `personal_data_index` table) holds one keyed hash of each normalised
  value — HMAC with the instance secret through the vault, never the value in clear — with its kind, entity, id, copy
  and field path, written in the write's own transaction (`modules/content/entries/server/personal.ts`,
  `writeEntryPersonalData` from `writeEntry` and the publish, and the generated record service). Privacy's look-up and
  erasure, and take-my-data, read the index instead of a scan: the `entries` source (`modules/content/entries/server/kept-data.ts`)
  asks `locatePersonalData` for the address's hash and erases the located values (`eraseLocatedPersonalData`, scrubbed in
  the located copies, the index rewritten in the same transaction). The `core:personal-data-index` data migration
  fills the table once and rebuilds it when `rotate-secrets` queues it again under the rotated secret
  (`modules/packages/packages/server/secrets-rotation.ts`).

## Tests

- `shade/test/features/privacy/server/privacy.test.ts` (Postgres): found without case across the core kinds; the
  audit entries hold no address; deleting removes the person's records and nobody else's; kept kinds are counted,
  not deleted; admins only; a malformed address is refused; a person found in a module backup, which is kept; a
  visitor's own download only with a confirmed address, audited without it.
- `shade/test/kernel/personal-data/personal-data-index.test.ts` (Postgres, RS5g): the index matches a full scan after
  every kind of write (save, publish, unpublish, trash, restore, purge, a record entity's create, update and delete);
  a changed or deleted value leaves no stale row; the table holds no value in clear; the data migration fills it and
  the rotation rebuilds it under the new secret; every declared personal field is covered; privacy's look-up finds
  what is kept and its erase scrubs it, leaving no stale row.
- `shade/test/modules/kv/kv/server/kv.test.ts`: "exports and erases a user's keys with the user account" (found by the
  account's address, erased before the account, and deleted with an account an admin deletes);
  `shade/test/modules/accounts/accounts/server/accounts.test.ts`: a user deleting their own account deletes their kv keys, and keeps
  the account when that erase fails; `privacy.test.ts`: a module's erase still finds the account, and a failing source
  is recorded, with no personal data deleted when it is the first.
- `shade/test/features/privacy/server/mentions.test.ts` (Postgres): the whole-address rule in values and keys, and the
  text scan finding exactly what the walk alone finds (case, escaped quotes, backslashes and line breaks, `\u` escapes,
  nested and scalar JSON, and addresses JSON text would escape, which skip the scan).
- `site/e2e/site.spec.ts`: a user downloads their data from the account page.
- Module service tests: contact messages found and deleted; appointments deleted and the time freed again;
  orders found and kept.
- `e2e/tests/privacy.spec.ts`: look up in capitals, download the file, delete, then nothing is left.

## Behaviour in detail

Facts the guide used to give, kept here for developers.

- The admin's look-up and erase send the address in the request body (`POST`), never in a URL, so it doesn't end up in
  server logs. Each kind is deleted in its own transaction. The download file is made in the browser. A visitor's own
  download (`GET /api/v1/account/data`, public API, visitor's cookie) needs an address Better Auth has confirmed;
  rate-limited to 10 per hour per IP, never cached (`no-store`), audited `privacy.export-own` without the address.
