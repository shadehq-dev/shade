# Fiscal records

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

Documents the law keeps (decision 0002 point 21.9, batch EB5; decision 0017 point 3): an invoice, a credit invoice, a
receipt. What the module SDK's `issueFiscalRecord` in the docs'
[background and services](https://docs.shadehq.dev/developers/modules/background-and-services) page is made of.
No screen of its own.

## Code

- Table: `server/fiscal-records.sql.ts`, `fiscal_records`: the owner (the module), its numbering series, the kind, the
  number (unique per owner and series), when it was issued and the date it is kept until, the contact it was issued to
  (on delete restrict: the contact stays with it), and the document (content type, size, SHA-256, body). Written once,
  never changed; not a module's private file, so neither the module's own retention nor its uninstalling reaches it.
- Service: `server/fiscal-records.ts`:
  - `issueFiscalRecord(ctx, { series, kind, at?, digits?, contactId?, contentType, render })`: only for the context
    SHADE made for a module and only in a transaction (numbering's `nextNumber`); takes the next number, has `render`
    make the document with it, keeps both with `keptUntil`: 00:00 on 1 January after the retention period of the country
    rules in force (decision 0019 point 2.5: seven whole years in the Netherlands while `country-nl` is on, the EU's
    minimum of five while no country module is), counted from the year of issue in the site's time zone, and names the
    country whose rules made it (`country`). NOT_FOUND while private files are
    switched off (decision 0002 point 19: fiscal records follow the `files` switch). A rollback leaves no record and
    gives the number back.
  - `fiscalRecordFile(ctx, id)`: one of the module's own records with its document, or null.
  - Retention: the fixed kind `fiscal-records`; its purge deletes the records whose `keptUntil` has passed.
  - Privacy: the source `fiscal-records` finds a person's records by their contacts (with each one's end date) and
    erases only those whose date has passed; the rest are counted as kept (`privacy.kinds.fiscalRecordsKept`).
- SDK (`shade/module-sdk/server.ts`, experimental): `issueFiscalRecord`, `fiscalRecordFile`, `fiscalRecordReference`
  (a nullable column referring to a record, set to null once retention deletes it) and the types.
- First user: commerce's invoices and credit invoices (series `invoices`).

## Tests

- `shade/test/business/fiscal-records/server/fiscal-records.test.ts` (Postgres): numbered and kept as issued, with its
  end date; another module's record not readable; a rollback leaves nothing; refused while files are off, for a
  made-up context and malformed input; counted as kept on erasure with its contact, purged once its date has passed.
- Commerce's `test/server/invoices.test.ts`: its invoice as a fiscal record, the PDF as issued, in the person's data.
