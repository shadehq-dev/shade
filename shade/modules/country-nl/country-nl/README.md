# country-nl

The `country-nl` module (decision 0019 point 2.5, batch RS10b): the Netherlands' country rules, registered with the
`business` module's country registry while the module is on. It is switched per instance (`switch: true`); several
country modules may be on at once, and a document names the country whose rules made it (the `country` column of
`fiscal_records`, written by `business/fiscal-records`).

The rules it registers (`shared/country-nl.ts`):

- **Invoice numbering**: a gap-free series per year, starting at the first number of the series (Dutch invoice law;
  numbering's `nextNumber` takes the number in the issuer's transaction, so a rollback gives it back).
- **Retention**: fiscal records are kept seven years, counted from the end of the year of issue (the
  Belastingdienst's seven-year retention of fiscal records).
- **Invoice fields**: the Belastingdienst's required invoice fields — the EU's minimum plus the seller's VAT number
  (btw-id) and KvK number, and the buyer's VAT number for an intra-Community supply.
- **VAT**: the Dutch rates on top of the EU's table (`EU_VAT_RATES`): 21% standard, 9% reduced.

The tables stay the `business` module's; this module reaches them through the business module's front door
(`modules/business/country`). With no country module on, `business` uses the EU's defaults (`EU_COUNTRY_RULES`).
