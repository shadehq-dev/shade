# Numbering

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

The business layer's gap-free number series (decision 0002 point 21.7, batch EB2): what the module SDK's `nextNumber`
in the docs' [background and services](https://docs.shadehq.dev/developers/modules/background-and-services) page is
made of. No screen.

## Code

- Table: `server/numbering.sql.ts`, `number_series`: one row per owner (the module's name), series and year, with the
  last number taken (`last`, at least 1).
- Service: `server/numbering.ts`, `nextNumber(ctx, series, { at?, digits? })`:
  - only for the context SHADE made for a module (`moduleOfContext`): the series is that module's own;
  - only in a transaction (`inTransaction`, or `withDb(ctx, tx)` on one): one insert-or-raise on the row, which stays
    locked until the caller commits, so a second caller waits, and a rollback gives the number back. A Postgres
    sequence would leave gaps and is not used;
  - the year is the one of `at` (default now) in the site's time zone (`readSiteSettings`): 23:30 UTC on 31 December
    is already next year in Amsterdam;
  - the first number of a new series is `firstNumber` (default 1), which a country's rules may set (the country
    contract's `invoiceNumbering.firstNumber`, decision 0019 point 2.5);
  - answers `{ number: '<year>-<sequence>', year, sequence }`, the sequence padded to `digits` (default 4);
  - a module's series stay when it is removed: installed again, it never repeats a number.
- SDK (`shade/module-sdk/server.ts`, experimental): `nextNumber`, `NextNumberOptions`, `TakenNumber`.
- First user: commerce's orders (`orders`, 6 digits) and its invoices and credit invoices (`invoices`, one series).

## Tests

- `shade/test/business/numbering/server/numbering.test.ts` (Postgres): 1, 2, 3 per series, padded; a new series each
  year in the site's time zone; each module its own series; a rollback leaves no gap; twelve callers at once get 1 to
  12; refused outside a transaction, for a context no module was given and for a malformed series.
- Commerce's `test/server/service.test.ts` and `test/server/invoices.test.ts`: its order and invoice numbers.
