# Money

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

The money amount type (decision 0018 point 9; C9), a part of the business layer since decision 0055 point 7.2 (batch
EB1). Browser-safe: the server, the admin, plugins and frontends use the same code.

## Code

- `shared/money.ts`: `Money` (`{ amount, currency }`, whole minor units, ISO 4217), `money`, `isMoney`, the arithmetic
  (`addMoney`, `subtractMoney`, `negateMoney`, `sumMoney`, `multiplyMoney`, `compareMoney`, `isZeroMoney`,
  `scaleMoney`, `allocateMoney`, `divideRounded`), `formatMoney` and `parseMoney`, with half-up or half-even rounding.
  The VAT helpers (`rateTenths`, `vatInGross`, `netOfGross`, `vatOnNet`) are here until tax (decision 0055 point 7.6,
  batch EB4) takes them.
- `shared/index.ts`: the front door, also the package export `@shadestack/core/money` for browser code.
- The plugin SDK re-exports it from `@shadestack/plugin-sdk/shared` (experimental); the money field
  (`shade/fields/money/shared.ts`) formats with it.
- No tables, no feature switch (`feature.ts`: business parts are always on).

## Tests

- `shade/test/business/money/shared/money.test.ts`.
