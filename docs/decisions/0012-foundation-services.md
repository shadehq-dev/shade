# 0012 — Foundation services in core

**Status: Accepted, amended by [0043](0043-headless-core-hosted.md), [0047](0047-site-as-a-frontend.md), [0054](0054-error-log-and-security-alerts.md), [0059](0059-website-editing-is-an-official-plugin.md)**

**Amended by** [0043](0043-headless-core-hosted.md) (point 2: the shared services plugins build on, payments, scheduling, visitor accounts and consent, stay in core so a plugin can count on them), [0047](0047-site-as-a-frontend.md) (analytics leaves core as the official plugin `analytics`) and [0054](0054-error-log-and-security-alerts.md) (the error log joins the foundation services; core needs it itself). Also [0059](0059-website-editing-is-an-official-plugin.md) (redirects leave the foundation services for the website plugin; core keeps where entries live, the paths registry).

**Since then** (18 October 2026): `/api/visitor/…` → `/api/v1/visitor/…` ([0039](0039-versioned-api.md)); `features/analytics` → the analytics plugin (`shade-plugin-analytics`); `plugins/appointments` and `plugins/commerce` → their own repositories (`shade-plugin-appointments`, `shade-plugin-commerce`); `apps/site/src/integrations/search-index.ts` → the shade-site repository.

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
- Services **stay dormant until used**: they do nothing until a plugin that requires them is switched on, or the
  client turns them on directly (search, forms, analytics). Their settings screens are always there for admins
  (October 2026): a plugin can only be switched on once the services it needs are set up, and core itself uses
  email (forms, visitor accounts, password links) and analytics (switched on on its own screen).
- Services cannot be switched off while a plugin that requires them is on.
- **Multi-language is not a service**: it is part of the content model (0015).
- A service is built together with the first plugin that needs it, not ahead of time.

## Consequences
- Plugins stay small and consistent; one payment integration serves every plugin that charges money.
- Service interfaces are internal contracts that several plugins rely on; changing one means updating its users
  in the same PR.

## Implementation notes
- **Redirects** (October 2026; `features/redirects`), the first service.
  - Storage: one redirect per old path (`redirects` table), normalised without a trailing slash, to a site path or a full http(s) URL, 301 or 302.
  - No chains: adding a redirect points older redirects past it, and loops are refused.
  - Automatic redirects: a page whose live slug changes (on publish, or when page settings go live at once) redirects its old path, and a path that is a page again keeps no redirect.
  - On the site: the build turns redirects into static redirect pages (`Astro.redirect` in the catch-all route); a page at the same path wins.
  - Admin: the Redirects screen, with permissions `redirects.read` and `redirects.manage` (editors too; never AI).
  - Moved addresses (October 2026): `public_paths` remembers where every page and item page was last public, per language. After a publish, each one that moved redirects from its old path (`followPublicPaths`), unless another page lives there now. That covers translated slugs, renamed posts and a template whose item address changed; pages and items that come back online under a new slug redirect too.
  - A switched-off plugin's item pages redirect too (decision 0011).
- **Email** (October 2026; `features/email`, decision 0020).
  - Interface: `sendEmail(ctx, { to, subject, text, replyTo }, source)`, plain text only. It throws CONFLICT when email isn't set up; a delivery failure waits in the log and is retried (known issue 3.8), except the test email, which fails at once.
  - Drivers: SMTP through nodemailer, always encrypted (TLS, or STARTTLS required), and Brevo over fetch.
  - Settings: stored in the shared `service_settings` table (`features/services`), with the SMTP password and Brevo key sealed with the vault.
  - Log: `email_log` records every attempt without its body (it may be personal).
  - Admin: an Email screen with a test email, for admins (`settings.update`).
  - Tests and development: `ServiceContext.mail` replaces the driver.
- **Payments** (October 2026; `features/payments`, decision 0006).
  - Interface: `createCheckout(ctx, { source, reference, amountCents, description, redirectUrl, locale, idempotencyKey })` returns the hosted checkout's URL. The same idempotency key returns the same payment.
  - Webhook: `POST /api/visitor/payments/webhook`. It only names a payment, which is re-fetched from the provider. A paid amount or currency that differs counts as failed.
  - Plugins: the plugin's `payments.onStatus` runs for every status it hasn't handled (`handled_status`). Throwing answers 500, so the provider retries.
  - Refunds: `refundPayment`, at most what is left.
  - Provider: Mollie over `fetch` (no SDK). The API key is sealed in `service_settings`, and test or live comes from the key.
  - Admin: a Payments screen with the key and the payments taken (`settings.update`).
  - Tests and development: `ServiceContext.payments` replaces the provider. The webhook address comes from `ServiceContext.publicUrl` (`PUBLIC_URL`).
  - Its first plugin is commerce (roadmap step 13, with Mollie).
- **Search** (October 2026; decision 0020).
  - Index: after the site build, Pagefind indexes the built pages into static files under `/pagefind` (`apps/site/src/integrations/search-index.ts`). There is no server or database at runtime.
  - What is indexed: only `<main>`, so the header and footer don't match. Pages marked `noindex` are left out.
  - Languages: pages are grouped by their `<html lang>`, so each language searches its own pages.
  - On the site: the Search block (`blocks/definitions/search.ts`) loads Pagefind's UI, styled with the theme variables. Editors set its headline and placeholder.
  - Not in the editor's live preview, because the index belongs to the build.
- **Scheduling** (October 2026; `features/scheduling`), built with its first plugin, **appointments** (Dimitri's choice).
  - Calendars belong to a plugin (`ensureCalendar(ctx, source, key, name)`). Each holds a time zone, opening periods per weekday, slot length, places per slot, closed days, minimum notice and how far ahead.
  - `availableSlots` gives the free slots between two local dates. `reserveSlot` locks the calendar row, so the last place is never taken twice. `cancelBooking` frees a place.
  - Times are local to the calendar's time zone, handled with `Intl` alone (no date library); clock changes are tested.
  - The calendar only holds time (`calendar_bookings`); who booked and why stays in the plugin.
  - Admin: `CalendarEditor`, a component that plugin pages show for their opening hours.
- **Appointments plugin** (`plugins/appointments`).
  - A booking block shows free times (radio buttons per day, loaded from the visitor API) and a short form, with a honeypot, a fill-time check and a rate limit.
  - The visitor gets a confirmation email in their language; the business gets a notification.
  - Admin: upcoming appointments with cancelling (the visitor is emailed), and the opening hours.
  - Switching it off is blocked while appointments are due in the next 24 hours.
- **Form builder** (October 2026; `features/forms`).
  - Forms are a built-in collection (`forms`): a name, fields (label, type, required, choices, help), a button, a message after sending, and where submissions are emailed. Editing uses the normal collection screens, with drafts and publishing; where submissions go is left out of the public API.
  - The **Form** block picks a form. The site resolves the forms a page uses at build, like data blocks (`RenderContext.forms`).
  - Fields are keyed by position (`f0`, `f1`…): repeater rows get new ids with every version, and the site and the service both read the published version.
  - Visitors post to `POST /api/visitor/forms/:id/submit`, rate-limited per IP. Only published forms and only their fields are accepted, each checked against its type. A honeypot and a fill-time check drop bots quietly. Only a keyed hash of the IP is kept.
  - Submissions keep labels with values (`form_submissions`), so they read right after a form changes. They are emailed to the form's addresses (reply-to: the first email field).
  - Admin: **Form submissions** (`collections.forms.read`). Read per form, download CSV (UTF-8 with BOM; values that would be spreadsheet formulas are defused), and delete one on request (`collections.forms.delete`).
- **Analytics** (October 2026; `features/analytics`). SHADE counts page views itself, with no external service.
  - No cookies are set, and no IP address or browser string is stored.
  - A visitor is recognised within one day only, by a keyed hash of IP, browser and date (`analytics_seen`), deleted the next day. Visitors therefore add up per day.
  - Bots, Do Not Track and Global Privacy Control are respected (not counted), as are the site's own paths.
  - Stored: views and visitors per day and path (`analytics_daily`; path `''` is the whole site) and referring hosts per day (`analytics_referrers`). Days are days in Amsterdam.
  - Switched on by admins. The site rebuilds; while on, `PublicSiteData.analytics` makes the layout include a small `sendBeacon` script (not in previews).
  - The hit route (`POST /api/visitor/analytics/hit`) answers 204 whatever the body (a malformed one is ignored); only its rate limit answers 429.
  - Admin: an Analytics screen (`pages.read`) with totals, a daily chart, top pages and referrers over 7, 30 or 90 days.
- **Commerce on the payments service** (October 2026; `plugins/commerce`, now in the catalog).
  - Checkout matches cart lines to published variants (prices come from the products). In one transaction it locks the stock of tracked SKUs in SKU order and checks it (CONFLICT names what is short), reserves it, and takes the next order number. Then `createCheckout` starts Mollie's payment; if that fails, the order fails and its stock is released.
  - The plugin's `payments.onStatus` handler: on `paid` it takes the reserved stock. If the reservation had lapsed, it takes the stock when there is some, and otherwise marks the order oversold (never refunded silently). Then the customer's and the shop's emails. On `failed`, `canceled` or `expired`, a pending order releases its stock. A job expires unpaid orders.
  - Admin: orders (search, status, details), marking shipped, cancelling unpaid orders, refunds (part or whole, via `refundPayment`), and stock per tracked SKU (never below what is reserved).
  - `commerce.products` is the shop's data source: title, first image, a ready price ("vanaf" when variants differ), the SKU of single-variant products, and the description; sortable by price. Products have item pages.
  - The plugin's own Mollie client and webhook are gone; it uses the payments service.
  - The schema generator now shortens index names over Postgres's 63 bytes with a stable hash, and the golden schema test lives in the admin app, which sees the whole catalog.
- **Commerce on the site** (October 2026). Four plugin blocks; plugins' block definitions are now registered on the site too (`pluginBlockDefinitions`), so their data blocks are resolved like core's.
  - **Product grid**: the first plugin data block. It shows the fields the editor chooses from `commerce.products`, plus "Add to cart" for single-variant products or a link to the product page otherwise.
  - **Add to cart**: for the products' item template, with `variants` bound to the product's. It offers a choice of variant, the price, a stock signal and the button.
  - **Cart and checkout**: the cart lives in localStorage, as SKUs and quantities. The block shows today's prices (`GET /api/visitor/commerce/cart`), takes the delivery details, and posts the checkout with an Idempotency-Key kept for retries. Then it goes to Mollie.
  - **Order status**: for the page Mollie sends customers back to (`confirmationPath`). It polls the order's status and empties the cart once paid.
  - Tests: `MOLLIE_API_URL` points the API at a local stand-in for Mollie (`e2e/fake-mollie.ts`), so a whole purchase is tested end to end.

## Update (October 2026): one time zone per site

Calendars held their own time zone, but nothing could change it and every calendar used `Europe/Amsterdam`. Decided
with Dimitri (2026-10-12, decision 2 of the section 5 known issues): the time zone is a **site setting**
(`timeZone`, Settings → Site), used by every calendar, and by analytics and retention for their days. One instance is
one business, so one time zone. A time zone stored in a calendar is ignored.

