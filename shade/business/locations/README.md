# Locations

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

The business layer's places, countries and addresses (decision 0055 point 7.3, batch EB2): the
[Locations](https://docs.shadehq.dev/guide/services/locations) screen in the docs, and the plugin SDK's countries,
postal addresses and `mainLocation`.

## Code

- Countries: `shared/countries.ts`: `COUNTRIES` (every ISO 3166-1 alpha-2 code), `EU_COUNTRIES` (the 27 member
  states), `isCountry`, `isEuCountry`, and `countryName(code, locale)` from the runtime's `Intl.DisplayNames`.
- Addresses: `shared/addresses.ts`: the postcode rules of the EU's 27 and the countries shops most often ship to
  (`isPostcodeOf`; any postcode elsewhere), `normalizePostcode` (`1234ab` in NL: `1234 AB`), `checkPostcode` (a
  schema's `.superRefine`, its issue on `postalCode` with the key `locations.errors.postcode`), `PostalAddress` (with
  an optional `region` for the US, Canada and Australia) and `formatAddress(address, { locale, country? })`: the lines
  the way the country writes them (postcode before the town in most of Europe, on its own line in the UK and Ireland,
  after the town and region in the US, Canada and Australia).
- Table: `server/locations.sql.ts`, `locations`: a name, the address in columns, `main`; at most one main location
  (a partial unique index).
- Service: `server/locations.ts`: `listLocations` (`settings.read`), `createLocation`, `updateLocation`,
  `deleteLocation` (`settings.update`, audited as `locations.*`, under an advisory lock so there is always exactly one
  main location while there are any: the first one, the one chosen, or the oldest left when the main one goes), and
  `mainLocation(ctx)` for plugins (no permission: the business's own address).
- API: `GET /api/locations`, `POST /api/locations`, `PUT /api/locations/:id` (with `baseUpdatedAt`), `DELETE
  /api/locations/:id` (`apps/api/src/http/controllers/locations.ts`).
- Admin: `admin/pages/locations.vue` (Settings → Locations).
- SDK (experimental): the shared names above in `@shadestack/plugin-sdk/shared`, and `mainLocation` in `/server`.
- First user: commerce: its countries, its checkout's postcode check, and its invoices' seller (the main location).

## Tests

- `shade/test/business/locations/shared/addresses.test.ts`: the countries, postcode checks, written postcodes and
  address layouts.
- `shade/test/business/locations/server/locations.test.ts` (Postgres): the first location is main, a chosen one takes
  over, the main one stays main, removing it promotes the oldest; a wrong postcode, a change made meanwhile and an
  editor are refused.
- `e2e/tests/locations.spec.ts`: the screen, the postcode refused on its field, a second main location, removing it.
