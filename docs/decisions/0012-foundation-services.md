# 0012 — Foundation services in core

## Context
Plugins will cover many sectors. Several need the same building blocks: a shop, bookings, event tickets and
donations all take payments; forms, orders and bookings all send email. Built per plugin, each would solve them
again, differently.

## Decision
- These are **foundation services** in core (`shade/features/<service>/`), not plugins:
  - payments
  - email and notifications
  - scheduling and availability
  - visitor accounts (see 0016)
  - site search
  - form builder
  - analytics
  - redirects (needed by 0011)
- Each has **one small, documented interface** that plugins call (`payments.createCheckout(…)`,
  `email.send(…)`). Providers behind it are swappable, like storage drivers (Mollie or Stripe, SMTP or a mail
  API).
- Services **stay dormant until used**: a service appears in the admin, with its own settings screen, once a
  plugin that requires it is switched on, or the client turns it on directly (search, forms, analytics).
- Services cannot be switched off while a plugin that requires them is on.
- **Multi-language is not a service**: it is part of the content model (0015).
- A service is built together with the first plugin that needs it, not ahead of time.

## Consequences
- Plugins stay small and consistent; one payment integration serves every plugin that charges money.
- Service interfaces are internal contracts that several plugins rely on; changing one means updating its users
  in the same PR.
