# Money

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

The money amount type (decision 0002 point 25; C9), a part of the business layer since decision 0002 point 21.2 (batch
EB1). Browser-safe: the server, the admin, modules and frontends use the same code.

## Code

- `shared/money.ts`: `Money` (`{ amount, currency }`, whole minor units, ISO 4217), `money`, `isMoney`, the arithmetic
  (`addMoney`, `subtractMoney`, `negateMoney`, `sumMoney`, `multiplyMoney`, `compareMoney`, `isZeroMoney`,
  `scaleMoney`, `allocateMoney`, `divideRounded`), `formatMoney` and `parseMoney`, with half-up or half-even rounding.
  The VAT helpers (`rateTenths`, `vatInGross`, `netOfGross`, `vatOnNet`) are tax's (`business/tax`, batch EB4).
- `shared/index.ts`: the front door for core and the module SDK, which import it by path (it is not a package export).
- The module SDK re-exports it from `@shadestack/module-sdk/shared` (experimental); the money field
  (`shade/modules/content/fields/money/shared.ts`) formats with it.
- No tables, no module switch (`feature.ts`: business parts are always on).
- First user: commerce (decision 0002 point 25). Its amounts are `Money` in euro, made by its `eur(cents)` over integer
  `…Cents` columns, rounded half-up; shipping split over the VAT rates is `allocateMoney` (the leftover on the largest
  share, then the highest rate), a refund's share of an invoice's VAT lines and reverse-charged shipping are
  `scaleMoney`, the admin's refund field is read by `parseMoney`, and amounts are written by `formatMoney` (`nl-NL`,
  `en-GB`), with no cents formatter of the shop's own. A property test holds every amount to the formulas the shop used
  before the type.

## Tests

- `shade/test/business/money/shared/money.test.ts`.
