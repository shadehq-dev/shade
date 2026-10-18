# 0028 — VAT in the shop: prices include VAT, a rate per product

**Status: Accepted**

**Since then** (18 October 2026): `shade/plugins/commerce/…` → the shade-plugin-commerce repository ([0044](0044-installed-plugins.md)).

## Context
The shop had no VAT at all: no rates, no VAT lines on emails or orders, and shipping was one flat amount
(known issue 3.1). Decision 0019 says commerce has to handle EU VAT rules. SHADE's clients are Dutch businesses
selling mostly to consumers, who see and compare prices including VAT.

In October 2026 Dimitri chose prices including VAT, with a rate per product.

## Decision
- **Prices are entered including VAT.** Each product has a VAT rate: 21% (standard, the default), 9% (reduced:
  food, books…) or 0%. All variants of a product share its rate.
- **VAT is worked out per rate from the amount including VAT**: VAT = round(amount × rate / (100 + rate)).
- **Shipping follows the goods.** On an order with several rates, the shipping and its VAT are split over the
  rates in proportion to the goods at each rate, which is the Dutch tax office's rule for mixed orders. Shipping
  alone counts at the standard rate.
- **Free shipping from an amount** (a shop setting; 0 means never). Shipping is otherwise still one amount per
  order.
- **The order keeps what was charged**: each line's rate, and the VAT per rate and in total. The cart, the
  customer's and the shop's emails, and the admin's order view show "including VAT N%" per rate.
- One calculation (`shade/plugins/commerce/shared/vat.ts`) serves both the cart in the browser and the checkout
  on the server, so they always agree.

## Consequences
- Orders from before this change have no VAT breakdown (they show none).
- **Not handled**: selling to businesses with prices excluding VAT, reverse-charge for EU businesses, and the EU
  One-Stop-Shop (above €10,000 a year in sales to consumers in other EU countries, their VAT rates apply).
  Shipping per country or weight is also still to come. These are open points on the shop page.
- **Update (October 2026):** reverse charge and the One-Stop-Shop are decision [0029](0029-eu-vat.md); shipping
  per country is a shop setting; shipping by weight is decision [0030](0030-shipping-by-weight.md).
- SHADE doesn't produce invoices; the order email and the admin show the VAT, and bookkeeping software takes it
  from there.
