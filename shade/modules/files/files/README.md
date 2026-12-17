# Private files

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

How it works, and its rules: [Private files](https://docs.shadehq.dev/developers/files) in the developer docs.

## Code

- `shade/modules/files/files/server/files.sql.ts`: `module_files` (module, key, content type, size, `bytea` body, created
  and updated).
- `shade/modules/files/files/server/files.ts` (the `files` module): `moduleFiles(ctx)` (`put`, `get`, `delete`, `list` by prefix
  with a cursor), `fileRowsOf` and `forgetFiles` (uninstalling, `modules/packages/packages/server/turn-off.ts`),
  `purgeFiles`.
- `shade/modules/files/files/server/purge.ts`: registers the files' purge with retention (`registerCapabilityPurge`): by the
  declared retention kind, by when a file was written. A module's files are found through its own personal data part,
  a source named `files`.
- The capability (`shared/capability.ts`, checked by `modules/packages/packages`): `files: { maxBytes, data }`, `maxBytes`
  at most `PLUGIN_FILES_TOTAL_MAX_BYTES` (1 GB: small files such as invoices, labels, UBL and signatures; decision 0013
  point 17), trusted modules only, may be optional.
- Email attachments (`modules/email/email/shared/email.ts`): `EmailMessage.attachments`, at most 5 and 10 MB together,
  each `{ filename, contentType, content }` in base64 (PDF, calendar, CSV, PNG or JPEG), kept with a message that waits
  to be tried again; `attachmentContent(bytes)`. The SMTP and Brevo drivers send them.
- The module SDK's server entry exports `moduleFiles`, `PLUGIN_FILE_MAX_BYTES`, `attachmentContent` and the types
  `ModuleFiles`, `ModuleFile`, `ModuleFileInfo` and `EmailAttachment`; `PLUGIN_FILE_MAX_BYTES` is 25 MB a file.
- The shop's invoices (the first user): numbered in their own unbroken series per year, given when an order is paid
  (about 8 KB each), the PDF attached to the customer's email, a credit invoice naming it for each refund, both
  downloadable from the order; the PDFs come from a small writer of the shop's own (standard Helvetica, no
  dependency).
- Usage limits (decision 0004 point 15, `../limits/README.md`): `server/limit-counts.ts` counts private files toward storage; `put` past it is refused, a replacement only for what it grows by. The module's `maxBytes` still holds too.

## The switch

Switchable (`switch: true` in `shade/exports/modules.ts`): an admin switches it off under Settings, Modules (decision 0003 point 20.5, `modules/settings/settings/server/module-switches.ts`, `kernel/module-switch.ts`). Off: A module's call into the capability is refused with NOT_FOUND (`CapabilityDefinition.feature`); the rows stay, and retention's purge still runs. Tables and rows stay. Tested in `test/modules/settings/settings/server/module-switches.test.ts` and `e2e/tests/modules.spec.ts`.

## Tests

- `shade/test/modules/files/files/server/files.test.ts` (Postgres): files kept, replaced by key, listed by prefix, and each
  module's only its own; a module without the capability, core's contexts, odd keys and files past the total refused
  (also four writes at the same moment); none when the change rolls back; purged by the retention kind, backed up and
  deleted. "allows at most 1 GB together" holds the capability's maximum.
- `shade/test/modules/email/email/server/email.test.ts`: "sends files with an email, keeps them while it waits to be tried
  again, and refuses odd ones".
- The shop: `shade-plugin-commerce` `test/server/pdf.test.ts` (the PDF writer) and `test/server/service.test.ts` ("makes an
  invoice when an order is paid…"), and `e2e/site/shop.spec.ts` (the paid order's invoice downloads as a PDF).
