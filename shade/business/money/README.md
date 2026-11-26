# Money

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

The money amount type (decision 0002 point 25; C9), a part of the business layer since decision 0002 point 21.2 (batch
EB1). Browser-safe: the server, the admin, plugins and frontends use the same code.

## Code

- `shared/money.ts`: `Money` (`{ amount, currency }`, whole minor units, ISO 4217), `money`, `isMoney`, the arithmetic
  (`addMoney`, `subtractMoney`, `negateMoney`, `sumMoney`, `multiplyMoney`, `compareMoney`, `isZeroMoney`,
  `scaleMoney`, `allocateMoney`, `divideRounded`), `formatMoney` and `parseMoney`, with half-up or half-even rounding.
  The VAT helpers (`rateTenths`, `vatInGross`, `netOfGross`, `vatOnNet`) are tax's (`business/tax`, batch EB4).
- `shared/index.ts`: the front door for core and the plugin SDK, which import it by path (it is not a package export).
- The plugin SDK re-exports it from `@shadestack/plugin-sdk/shared` (experimental); the money field
  (`shade/fields/money/shared.ts`) formats with it.
- No tables, no feature switch (`feature.ts`: business parts are always on).

## Tests

- `shade/test/business/money/shared/money.test.ts`.
