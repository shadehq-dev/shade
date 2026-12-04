# Tax

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

VAT for the EU's 27 (decision 0002 point 21.6, batch EB4; decision 0002 point 25): the
[VAT rates](https://docs.shadehq.dev/guide/services/vat-rates) screen in the docs, and the module SDK's VAT names.
Moved out of commerce (K3, V1) and out of money (its VAT helpers). No product decisions: prices, shipping and which
customers may order without VAT stay with the module that sells.

## Code

- Browser-safe (`shared/`):
  - `vat.ts`: `rateTenths`, `vatInGross`, `netOfGross`, `vatOnNet` (exact on the money type) and `formatVatRate`.
  - `rates.ts`: `VAT_CATEGORIES` (`standard`, `reduced`, `zero`), `toVatCategory`, `EU_VAT_RATES` and
    `EU_VAT_RATES_AS_OF` (defaults with a date, never fetched), `chargedRate(category, { home, country, oss, rates })`.
  - `supply.ts`: `normalizeVatNumber`, `isVatNumberOf` (each country's format; Greece's `EL`), `isExport` (outside the
    EU, 0%) and `isReverseCharge({ home, country, vatNumber })`.
  - `breakdown.ts`: `vatBreakdown(lines, followingCents, standardRate, currency)` (the VAT per rate; shipping follows
    the goods in proportion) and `totalVat`.
  - `settings.ts`: what the screen sends and gets (`VatRateChange`, `VatRatesView`), `VatNumberCheck`, the
    One-Stop-Shop report's shape (`Quarter`, `OssReport`).
- Tables (`server/tax.sql.ts`): `vat_rates` (the business's own rate per country and kind, and one pending rate from a
  date; no row: the default) and `tax_settings` (one row: `vies`).
- Services:
  - `server/rates.ts`: `vatRatesAt(ctx, at)` (the rates in force, for modules; a pending rate from 00:00 on its date
    in the site's time zone), `listVatRates` (`settings.read`), `setVatRate` (`settings.update`, audited
    `tax.vat-rates.update`).
  - `server/vies.ts`: `setVatNumberCheck` (`settings.update`, audited `tax.vies.update`) and
    `checkVatNumber(ctx, country, vatNumber)`: the format while VIES is off; when on, one POST of the country code and
    number to VIES's REST service through `kernel/outbound.ts` with tax's breaker (owner `tax`, 5 seconds), answering
    `{ valid, checkedBy: 'vies' | 'format' | 'format-vies-unanswered' }`. It never throws for VIES's failures.
    `setTaxSeams` is the tests' stand-in (the SDK's testing `stubVies`).
  - `server/oss.ts` and `server/manifest.ts`: the manifest part `taxSales` (`(ctx, { from, to }) => TaxSale[]`, a
    trusted module's sales and refunds at another EU country's VAT), and `ossReport(ctx, quarter)` (`settings.read`):
    per EU country and rate the taxable amount and the VAT of the quarter (from 00:00 on its first day in the site's
    time zone), from every module that is on; `ossCsv` writes it for the bookkeeper.
- API: `GET /api/tax/rates`, `PUT /api/tax/rates`, `PUT /api/tax/vies`, `GET /api/tax/oss?quarter=2026-Q4`
  (`&format=csv`) (`apps/api/src/http/controllers/tax.ts`).
- Admin: `admin/pages/vat-rates.vue` (Settings → VAT rates): the VIES switch, the rates, the One-Stop-Shop report.
- SDK (experimental): the shared names in `@shadestack/module-sdk/shared`; `vatRatesAt`, `checkVatNumber`, `TaxSale`,
  `TaxSalesSource` in `/server`; the manifest part `taxSales`; `stubVies` in `/testing`.
- Before a release: `pnpm vat-rates:check` (`scripts/vat-rates-check.ts`) says how old `EU_VAT_RATES_AS_OF` is and
  warns past 12 months. Then compare `EU_VAT_RATES` with the European Commission's "VAT rates in the EU" list and
  update both in their own pull request.
- First user: commerce (its prices, reverse charge, exports, its invoices in the One-Stop-Shop report).

## Tests

- `shade/test/business/tax/shared/`: the VAT arithmetic, categories, rates, reverse charge, exports and the breakdown.
- `shade/test/business/tax/server/tax.test.ts` (Postgres): the rates screen's permissions, audit, validation and
  pending rates; VIES off, on (what is sent), saying no and not answering; the report's sums per country and rate,
  its quarter in the site's time zone, its CSV, and only modules that are on.
- `shade/test/scripts/vat-rates-check.test.ts`: the warning past 12 months.
- `e2e/tests/vat-rates.spec.ts`: a rate of the business's own, a pending one, back to the default; the VIES switch;
  an empty quarter.
- Commerce's `test/server/vat-rates.test.ts` (the rates in its cart and checkout, VIES at checkout) and
  `test/server/invoices.test.ts` (its part of the report).
