# 0020 — Email, icons and site search

**Status: Accepted**

## Context
Several foundation services (0012) need a third-party library: sending email (forms, the contact form, visitor
accounts, order mails), showing icons on the static site (the features block, social links) and searching the
site. Each is a dependency every client's instance carries, so Dimitri chose them (October 2026).

## Decision
- **Email: two drivers behind one interface.** SMTP through `nodemailer`, which works with any provider a client
  already has (an EU host, Microsoft 365, Scaleway TEM), and one mail API over `fetch`: **Brevo** (EU, France).
  The client picks the driver and enters its settings in the CMS; secrets are stored like plugin secrets (0011).
- **Icons: `@iconify-json/lucide`**, the set the admin already uses. The site looks icons up at build time and
  inlines them as SVG, so visitors load nothing extra. Editors pick `i-lucide-*` names. Lucide has no logo for
  every platform; those show their name instead.
- **Search: Pagefind.** The site build indexes the published pages per language; search runs in the visitor's
  browser against static files, with no server or database at runtime.

## Consequences
- `nodemailer` and `pagefind` join the dependencies when their services are built; `@iconify-json/lucide` is a
  dependency of the `shade` package now.
- Another mail API is another driver, written when a client needs it.
- Search only knows what is published and built; personal or live content (0014) is not searchable.
