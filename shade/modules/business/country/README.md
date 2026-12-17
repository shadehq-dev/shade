# country: the country contract and registry

The `business` module's `country` part (decision 0019 point 2.5, batch RS10b): the one fixed contract
(`CountryRules`: `invoiceNumbering`, `invoiceFields`, `retention`, `vatRules`) and the registry of the country
modules' rules. With no country module on, `business` uses the EU's defaults (`EU_COUNTRY_RULES`): no gap-free
rule for numbering, the EU's minimum retention for fiscal records (five years — the VAT Directive leaves the period
to each member state and five is the shortest any sets), the EU VAT Directive's minimum invoice fields, and the EU's
rates (`EU_VAT_RATES`) as they stand.

Several country modules may be on at once; `activeCountryRules()` reads the module switch, so a registered country
applies only while its module is on. `homeCountryRules()` picks the rules of the business's main location's country —
the rules that make the instance's documents, named on each fiscal document (the `country` column of
`fiscal_records`). The first country module is `country-nl` (`shade/modules/country-nl/`). The tables stay the
`business` module's; a country module reaches them through this front door.
