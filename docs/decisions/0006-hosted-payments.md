# 0006 — Payments through a hosted checkout

**Status: Accepted**

**Since then** (18 October 2026): commerce is an installed plugin in its own repository, `shade-plugin-commerce` ([0044](0044-installed-plugins.md)).

## Decision
Commerce (phase 10) uses the payment provider's hosted checkout (Mollie first, behind a `PaymentProvider`
interface). Card data never touches the client's server.

## Reasons
- Keeps the instance out of PCI DSS scope beyond the simplest questionnaire.
- The provider is the one external service a shop cannot avoid; it is the client's own account.

## Consequences
- Checkout: validate cart and stock, reserve stock in a transaction, create the payment, redirect.
- Webhooks are verified and the payment is re-fetched from the provider before an order is marked paid.
- Every checkout request carries an idempotency key; retries never double-charge.
