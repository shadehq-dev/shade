# 0030 — Shipping by weight in the shop

**Status: Accepted**

**Since then** (18 October 2026): `/api/visitor/commerce/cart` → `/api/v1/visitor/commerce/cart` ([0039](0039-versioned-api.md)); core's migration `0029_shipping_weight` → core's history restarted at `0000_baseline`, and the shop's tables are in the commerce plugin's own migrations ([0044](0044-installed-plugins.md)).

## Context
The shop charges one shipping amount per order, or an amount of the delivery country's own (*Shipping per
country*), and ships free from a threshold. Heavy goods (furniture, bags of soil, crates) cost a shop more to send
than one amount covers. Decision 0028 left shipping by weight to come; in October 2026 Dimitri first kept it open,
then chose to build it.

## Decision
- **A weight per variant**, in grams, with the packaging (*Weight (grams)* in the product's variants). Empty means it
  weighs nothing, so existing products keep shipping as before.
- **Weight bands add a surcharge on top of the country's amount** (*Shipping by weight*, a shop setting, up to 10):
  "from 5,000 g: + € 3.00". The heaviest band the parcel reaches counts; below the lightest band nothing is added.
  The parcel's weight is the sum of each line's weight × quantity.
- So shipping = (the country's own amount, or the shop's one amount) + the weight surcharge. One table of countries
  and one of weights stay small and easy to read; a full country × weight grid would need up to 140 amounts for
  the same effect most carriers' rates give roughly (a base price per zone, more for heavier parcels).
- **Free shipping still wins**: an order above the free-shipping amount ships free, whatever it weighs. A shop that
  does not want that for heavy goods leaves the free-shipping amount at 0.
- One rule (`shippingFor` in `shared/vat.ts`) serves the cart and the checkout, as before. The cart gets each line's
  weight and the bands from `GET /api/visitor/commerce/cart`.

## Consequences
- New nullable column `weight_grams` on the products' variant tables (migration `0029_shipping_weight`).
- Orders keep the shipping they were charged, not the weight.
- Not done: a maximum weight per parcel, or splitting heavy orders into several parcels. A shop that needs it sets a
  high band.
