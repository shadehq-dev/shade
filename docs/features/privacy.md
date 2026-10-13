# Personal data per person

When someone asks what the site keeps about them, or asks for it to be deleted (GDPR articles 15 and 17), an
admin looks them up by email address on **Personal data**. They can see what each part of SHADE and its plugins
keeps, download it all as a JSON file, and delete what the law allows. See decision 0019.

## What a user can do

- **Admins**: look up an email address (case doesn't matter), see the number of records per kind, download them as
  JSON, and delete everything that may be deleted in one go (after a confirmation).
- **Visitors with an account**: download their own data on the site's account page (*Download my data*), the same
  file an admin would make for their address.
- Editors don't see the screen. Editor accounts are not a person's data in this sense: an admin deletes them on
  the [Users](users.md) screen.

| Action | Permission | Roles |
| --- | --- | --- |
| Look up, download | `settings.update` | admin |
| Delete | `settings.update` | admin |
| Download one's own data | a signed-in visitor account with a confirmed address | visitors |

## Screens

**Personal data** (sidebar, under the settings group, route `/privacy`): an intro, an *Email address* field and
*Look up*. With results, a card with the address, one line per kind ("Form submissions: 2"), the reason for kinds
that are kept, and the buttons *Download (JSON)* and *Delete everything that may go*. The confirmation says what
goes and that orders stay. Nothing found: "Nothing is kept about …". The file is made in the browser
(`personal-data-<address>.json`).

## What is covered

| Kind | Key | Matched on | On delete |
| --- | --- | --- | --- |
| Website account | `visitor-account` | the account's address | deleted, with its sessions |
| Form submissions | `form-submissions` | any answer equal to the address | deleted |
| Emails sent to them | `email-log` | the log's recipients | deleted |
| Appointments | `appointments.appointments` | the booking's address | deleted; upcoming ones free their time |
| Orders | `commerce.orders` | the customer's address | **kept**: bookkeeping records, seven years by law (then deleted by [retention](retention.md)) |
| Backups of uninstalled plugins | `plugin-backups` | the address anywhere in the backup | **kept** whole: a backup holds other people's data too and is not edited; it goes 90 days after the uninstall ([retention](retention.md), decision 26) |

Plugin kinds apply also while the plugin is switched off.

## Rules and limits

- The address travels in the request body (`POST`), never in a URL, so it doesn't end up in server logs.
- Looking someone up and deleting are both recorded in the audit log, with counts per kind and without the
  address (`privacy.find`, `privacy.erase`, target type `person`).
- Each kind is deleted in its own transaction.
- **A visitor's own download** (`GET /api/visitor/account/data`, on the public API with the visitor's cookie): only
  for a signed-in account whose address Better Auth has confirmed, so nobody gets someone else's data by signing up
  with their address. Rate-limited to 10 per hour per IP, never cached, and audited as `privacy.export-own`
  without the address. The account page saves it as `my-data.json`.
- **The audit log** is not searched: its summaries never name a visitor (a canceled appointment is "Canceled an
  appointment"; a refund's reason is in the entry's details, typed by the admin). Editors' own addresses do appear
  in user-management entries, which go with the audit log's retention (two years by default).

## For developers

- Service: `shade/features/privacy/server/privacy.ts`: `registerPersonalData`, `findPersonalData`,
  `exportOwnPersonalData`, `erasePersonalData`, and the core sources. Schemas in `shared/privacy.ts` (`PersonQuery`).
- Plugins: the manifest's `personalData` field (`shade/platform/plugins/define.ts`):
  `[{ key, label, find(ctx, email), erase?(ctx, email) | keepReason }]`. The loader prefixes keys with the plugin
  name. `email` is lowercase; compare with `lower(column)`.
- API: `POST /api/privacy/find` and `POST /api/privacy/erase` with `{ email }`
  (`apps/admin/server/app/routes/admin/privacy.ts`); `GET /api/visitor/account/data` for the visitor
  (`apps/admin/server/app/app.ts`), with the button in `apps/site/src/components/AccountPage.astro`.
- Admin: `shade/features/privacy/admin/pages/privacy.vue`.

## Tests

- `shade/features/privacy/server/privacy.test.ts` (Postgres): found without case across the core kinds; the
  audit entries hold no address; deleting removes the person's records and nobody else's; kept kinds are counted,
  not deleted; admins only; a malformed address is refused; a person found in a plugin backup, which is kept; a
  visitor's own download only with a confirmed address, audited without it.
- `e2e/site-tests/site.spec.ts`: a signed-in visitor downloads their data from the account page.
- Plugin service tests: contact messages found and deleted; appointments deleted and the time freed again;
  orders found and kept.
- `e2e/tests/privacy.spec.ts`: look up in capitals, download the file, delete, then nothing is left.

## Open points

None known.
