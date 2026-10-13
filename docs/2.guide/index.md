# Guide

Everything SHADE can do, feature by feature. Every page follows the same outline:

- *What users can do*, *Who may do it*, *In the admin* and *On the website*: the feature as editors, admins and
  visitors meet it.
- *Rules and limits*: the exact behaviour, such as sizes, checks and what happens in edge cases.
- *For developers*: a link to the feature's page under *[Feature code](../3.developers/5.features/index.md)* in the
  developer docs, which lists its folders, services, tables, API routes, admin screens and tests.
- *Open points*: known gaps and inconsistencies. [Known issues](../4.project/2.known-issues.md) collects them in
  one list.

The pages are written from the code and updated in the same pull request as the feature.

## Layers

Every feature belongs to one of three layers:

- **Core**: what every site needs, always there.
- **Foundation service**: a shared service in the core that plugins build on, such as email or payments. It stays
  dormant until something uses it.
- **Plugin**: an optional feature that an admin switches on and off per client.

## Content

| Feature | What | Layer |
| --- | --- | --- |
| [Collections and entries](1.content/1.collections.md) | Content types (pages, posts, plugin collections), their lists and the entry editor | Core |
| [Field types](1.content/2.fields.md) | The 17 kinds of field a collection is made of | Core |
| [Drafts, publishing and history](1.content/3.versions.md) | Drafts, publish, versions, comparing and restoring | Core |
| [Languages](1.content/4.languages.md) | Content in several languages; the admin in Dutch and English | Core |
| [Data sources](1.content/5.data-sources.md) | Lists of items on pages: the List block and its sources | Core |
| [Redirects](1.content/6.redirects.md) | Old addresses that lead to new ones | Core |

## Pages and design

| Feature | What | Layer |
| --- | --- | --- |
| [Pages and the visual editor](2.pages-and-design/1.pages.md) | Building pages from blocks with a live preview | Core |
| [Header and footer](2.pages-and-design/2.layout.md) | Navigation and footer, edited with the pages | Core |
| [Media](2.pages-and-design/3.media.md) | Images and documents, variants, focal point, storage | Core |
| [Theme and site settings](2.pages-and-design/4.theme.md) | Colours, fonts, site name, SEO defaults, languages | Core |

## Website and publishing

| Feature | What | Layer |
| --- | --- | --- |
| [The website](3.website-and-publishing/1.website.md) | The static site, its blocks, search, sitemap and SEO | Core |
| [Publishing and preview](3.website-and-publishing/2.publishing.md) | Deploys after publishing, previews of drafts | Core |
| [Visitor accounts](3.website-and-publishing/3.visitors.md) | Visitors signing in, personal pages | Foundation service |

## Users, security and privacy

| Feature | What | Layer |
| --- | --- | --- |
| [Users and roles](4.users-and-security/1.users.md) | Admins, editors and AI users; what each may do | Core |
| [Signing in](4.users-and-security/2.sign-in.md) | Passwords, two-factor, passkeys | Core |
| [API tokens](4.users-and-security/3.api-tokens.md) | Tokens for site builds and AI clients | Core |
| [Audit log](4.users-and-security/4.audit.md) | Who changed what, when | Core |
| [Request protection](4.users-and-security/5.protection.md) | Rate limits, idempotency, webhook signatures | Core |
| [Personal data](4.users-and-security/6.privacy.md) | One person's data: look up, export, delete | Core |
| [Data retention](4.users-and-security/7.retention.md) | Personal data deleted after a period per kind | Core |
| [Consent banner](4.users-and-security/8.consent.md) | Asks visitors before plugins load what needs consent | Core |

## Services

| Feature | What | Layer |
| --- | --- | --- |
| [Email](5.services/1.email.md) | SMTP or Brevo, test email, log | Foundation service |
| [Forms](5.services/2.forms.md) | The form builder and its submissions | Foundation service |
| [Payments](5.services/3.payments.md) | Mollie checkout and refunds | Foundation service |
| [Scheduling](5.services/4.scheduling.md) | Calendars and free time slots | Foundation service |
| [Analytics](5.services/5.analytics.md) | Cookie-free page view counts | Foundation service |

## Plugins

| Feature | What | Layer |
| --- | --- | --- |
| [Plugins](6.plugins/1.managing.md) | Switching plugins on and off, settings, the guided turn-off, uninstall | Core |
| [Appointments](6.plugins/2.appointments.md) | Visitors book a time | Plugin |
| [Shop](6.plugins/3.shop.md) | Products, cart, checkout, orders | Plugin |

## AI

| Feature | What | Layer |
| --- | --- | --- |
| [AI assistants (MCP)](7.ai/1.assistants.md) | AI clients editing drafts, and reviewing what they changed | Core |
| [Connecting an AI assistant](7.ai/2.connecting.md) | Setting up an AI user, a token and the MCP client | Core |

