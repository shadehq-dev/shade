# 0029 — EU VAT in the shop: One-Stop-Shop and reverse charge

**Status: Accepted**

**Since then** (18 October 2026): `shade/plugins/commerce/…` → the shade-plugin-commerce repository ([0044](0044-installed-plugins.md)).

## Context
Decision 0028 gave the shop Dutch VAT: prices include VAT, with a rate per product (21, 9 or 0). It left out
selling to businesses in other EU countries (reverse charge) and the EU One-Stop-Shop (OSS): above €10,000 a year in
sales to consumers in other EU countries, a shop charges each consumer's own country VAT. Section 5 of the known
issues listed both. In October 2026 Dimitri chose to build both.

## Decision
- **Prices stay including VAT, and a consumer pays the same price everywhere.** Only the VAT inside the price
  changes. That is how most Dutch webshops do it, and the cart never surprises anyone.
- **A product's rate is a category.** 21 is standard, 9 reduced, 0 zero. With OSS the delivery country's rate for
  that category applies: its standard rate, or its main reduced rate (7% in Germany, 5.5% in France…). Zero stays
  zero. The rates per country are in `shade/plugins/commerce/shared/eu-vat.ts` (as of 2026). A reduced category that
  differs per country (books, food) is approximated by the main reduced rate, so a shop should check its goods with
  its bookkeeper.
- **OSS is a shop setting** (*Charge the customer's country VAT*), off by default. Under the threshold a Dutch shop
  may keep charging Dutch VAT, and must register for OSS before switching it on.
- **Reverse charge** (*Sell to businesses*, off by default): the cart offers "I am ordering for a business" with the
  company name and VAT number.
  - A business in another EU country whose VAT number has that country's format pays the price without Dutch VAT,
    and no VAT is charged. The order, the emails and the admin say "VAT reverse-charged (Article 196 VAT
    Directive)" with the company and the number.
  - A Dutch business pays Dutch VAT as usual.
  - A number that does not fit the delivery country is refused at checkout, rather than silently charging VAT.
- **The number's format is checked, not VIES.** An instance uses no outside services (CLAUDE.md), so checking the
  number in the EU's VIES database is the business's own step. The help text says so.
- Shipping follows the goods as in 0028: at the delivery country's rates with OSS, and without VAT in the same
  proportion as the goods when reverse-charged.
- One calculation (`chargeOrder` in `eu-vat.ts`) serves the cart and the checkout, so they always agree. Each
  order keeps what was charged: the line prices and rates (now with decimals), the VAT per rate, the VAT country,
  whether it was reverse-charged, the company and the VAT number.

## Consequences
- Lines store their charged rate as `numeric(4,1)` (5.5, 13.5, 25.5).
- SHADE still makes no invoices. The emails and the admin hold what bookkeeping software needs.
- Countries outside the shop's 14 are not offered, as before (`SHIPPING_COUNTRIES`).
- Shipping by weight: decision [0030](0030-shipping-by-weight.md).
