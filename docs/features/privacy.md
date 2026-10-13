# Personal data per person

When someone asks what the site keeps about them, or asks for it to be deleted (GDPR articles 15 and 17), an
admin looks them up by email address on **Personal data**. They can see what each part of SHADE and its plugins
keeps, download it all as a JSON file, and delete what the law allows. See decision 0019.

## What a user can do

- **Admins**: look up an email address (case doesn't matter), see the number of records per kind, download them as
  JSON, and delete everything that may be deleted in one go (after a confirmation).
- Editors don't see the screen.

| Action | Permission | Roles |
| --- | --- | --- |
| Look up, download | `settings.update` | admin |
| Delete | `settings.update` | admin |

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
| Contact form messages | `contact-form.messages` | the sender's address | deleted |
| Appointments | `appointments.appointments` | the booking's address | deleted; upcoming ones free their time |
| Orders | `commerce.orders` | the customer's address | **kept**: bookkeeping records, seven years by law (then deleted by [retention](retention.md)) |

Plugin kinds apply also while the plugin is switched off.

## Rules and limits

- The address travels in the request body (`POST`), never in a URL, so it doesn't end up in server logs.
- Looking someone up and deleting are both recorded in the audit log, with counts per kind and without the
  address (`privacy.find`, `privacy.erase`, target type `person`).
- Each kind is deleted in its own transaction.

## For developers

- Service: `shade/features/privacy/server/privacy.ts`: `registerPersonalData`, `findPersonalData`,
  `erasePersonalData`, and the core sources. Schemas in `shared/privacy.ts` (`PersonQuery`).
- Plugins: the manifest's `personalData` field (`shade/platform/plugins/define.ts`):
  `[{ key, label, find(ctx, email), erase?(ctx, email) | keepReason }]`. The loader prefixes keys with the plugin
  name. `email` is lowercase; compare with `lower(column)`.
- API: `POST /api/privacy/find` and `POST /api/privacy/erase` with `{ email }`
  (`apps/admin/server/app/routes/admin/privacy.ts`).
- Admin: `shade/features/privacy/admin/pages/privacy.vue`.

## Tests

- `shade/features/privacy/server/privacy.test.ts` (Postgres): found without case across the core kinds; the
  audit entries hold no address; deleting removes the person's records and nobody else's; kept kinds are counted,
  not deleted; admins only; a malformed address is refused.
- Plugin service tests: contact messages found and deleted; appointments deleted and the time freed again;
  orders found and kept.
- `e2e/tests/privacy.spec.ts`: look up in capitals, download the file, delete, then nothing is left.

## Open points

- Editor accounts are deleted on the Users screen, not here ([Users](users.md)).
- **Audit summaries can still name a person** (for example a canceled appointment); they go with the audit log's
  own retention period.
- **Plugin uninstall backups** are not searched.
- Visitors can't download their own data on the site; an admin does it for them.
