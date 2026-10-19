# 0019 — Built for the Dutch and European market

**Status: Accepted, amended by [0065](0065-accessibility-checked-on-the-tree.md)**

**Amended by** [0065](0065-accessibility-checked-on-the-tree.md) (WCAG 2.1 AA is enforced on publish for what an editor's tree and styles show; errors block publishing).

**Since then** (18 October 2026): analytics (0012) is the official plugin `analytics` ([0047](0047-site-as-a-frontend.md)).

## Context
Most clients are Dutch businesses; SHADE aims at the European market. That affects the admin's language,
privacy, accessibility and the providers behind foundation services (0012).

## Decision
**Admin interface in Dutch and English from the start.**
- Every text in the admin goes through translation keys; Dutch and English ship first, more European languages
  can be added as files.
- Each editor picks their admin language; the default follows the browser.
- Dates, numbers and currency are formatted for the chosen language (EUR by default).
- The admin text is prepared for translation while the screens move into feature folders (0009), so no screen is
  touched twice. Plugins ship their own admin translations in their `admin/` part.
- This is separate from content languages (0015).

**Privacy (GDPR) by default.**
- Each client's data stays on their own server (0005), chosen in an EU region.
- Analytics (0012) is privacy-friendly by default; anything that needs consent goes through a consent banner
  provided by core, never by individual plugins (built in decision 0027: plugins declare categories, core shows
  the banner).
- Visitor data can be exported and deleted across core and every plugin, including plugins that are switched off
  (0011).

**Accessibility.**
- The European Accessibility Act applies to e-commerce and other consumer services. Blocks, the site's live
  parts and visitor flows (checkout, booking, login) target WCAG 2.1 AA.
- The editor helps where it can (required alt text already blocks publishing; heading order and contrast
  warnings can follow).

**EU-first providers** behind foundation services: Mollie for payments (0006), EU-based email delivery, no
service that moves visitor data outside the EU without the client choosing it.

## Consequences
- An admin translation dependency (Nuxt's i18n module) is added when the admin screens move; confirmed then.
- Commerce has to handle EU VAT rules when it is built (Dutch VAT built in decision 0028).
- Accessibility checks join the browser tests.

## Implemented (October 2026, accessibility checks)
- The browser tests check every kind of site page and the admin's main screens (the editor included) against WCAG 2.1 A and AA with axe (`@axe-core/playwright`, `e2e/a11y.ts`). A violation fails the test with the rule, the elements and the contrast found.
- The site passed as built. In the admin, the checks found and fixed:
  - Nuxt UI's 500 shades are too light for text and behind white text; light mode now uses darker shades for primary and the status colours, and for muted and dimmed text (`main.css`).
  - Table row checkboxes and row-action buttons were unnamed: `ariaLabel` passed through `h()` never became `aria-label`.
  - Filter selects had no name.
  - The email log's scroll area couldn't be reached by keyboard.

