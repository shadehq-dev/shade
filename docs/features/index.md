# Features

What SHADE can do, feature by feature: what users can do, who may do it, where it is in the admin and on the
website, the rules, and where the code and tests are. Each page is written from the code and updated in the same
pull request as the feature (CLAUDE.md).

Every page has the same sections: *What users can do*, *Who may do it*, *In the admin*, *On the website*, *Rules
and limits*, *For developers*, *Tests* and *Open points*. Open points collect known gaps and inconsistencies.
[Known issues](../known-issues.md) ranks all of them in one list.

## Layers

- **Core**: what every site needs, always there.
- **Foundation service**: core services that plugins build on (decision
  [0012](../decisions/0012-foundation-services.md)); dormant until something uses them.
- **Plugin**: switched on and off per client by an admin (decision
  [0011](../decisions/0011-switchable-plugins.md)).

## Content

| Feature | What | Layer |
| --- | --- | --- |
| [Collections and entries](collections.md) | Content types (pages, posts, plugin collections), their lists and the entry editor | Core |
| [Field types](fields.md) | The 17 kinds of field a collection is made of | Core |
| [Drafts, publishing and history](versions.md) | Drafts, publish, versions, comparing and restoring | Core |
| [Languages](languages.md) | Content in several languages; the admin in Dutch and English | Core |
| [Data sources](data-sources.md) | Lists of items on pages: the List block and its sources | Core |
| [Redirects](redirects.md) | Old addresses that lead to new ones | Core |

## Pages and design

| Feature | What | Layer |
| --- | --- | --- |
| [Pages and the visual editor](pages.md) | Building pages from blocks with a live preview | Core |
| [Header and footer](layout.md) | Navigation and footer, edited with the pages | Core |
| [Media](media.md) | Images and documents, variants, focal point, storage | Core |
| [Theme and site settings](theme.md) | Colours, fonts, site name, SEO defaults, languages | Core |

## Website and publishing

| Feature | What | Layer |
| --- | --- | --- |
| [The website](website.md) | The static site, its blocks, search, sitemap and SEO | Core |
| [Publishing and preview](publishing.md) | Deploys after publishing, previews of drafts | Core |
| [Visitor accounts](visitors.md) | Visitors signing in, personal pages | Foundation service |

## Users and security

| Feature | What | Layer |
| --- | --- | --- |
| [Users and roles](users.md) | Admins, editors and AI users; what each may do | Core |
| [Signing in](sign-in.md) | Passwords, two-factor, passkeys | Core |
| [API tokens](api-tokens.md) | Tokens for site builds and AI clients | Core |
| [Audit log](audit.md) | Who changed what, when | Core |
| [Request protection](protection.md) | Rate limits, idempotency, webhook signatures | Core |

## Services

| Feature | What | Layer |
| --- | --- | --- |
| [Email](email.md) | SMTP or Brevo, test email, log | Foundation service |
| [Forms](forms.md) | The form builder and its submissions | Foundation service |
| [Payments](payments.md) | Mollie checkout and refunds | Foundation service |
| [Scheduling](scheduling.md) | Calendars and free time slots | Foundation service |
| [Analytics](analytics.md) | Cookie-free page view counts | Core (a plugin candidate) |
| [Data retention](retention.md) | Personal data deleted after a period per kind | Core |
| [Consent banner](consent.md) | Asks visitors before plugins load what needs consent | Core |
| [Personal data](privacy.md) | One person's data: look up, export, delete | Core |

## Plugins

| Feature | What | Layer |
| --- | --- | --- |
| [Plugins](plugins.md) | Switching plugins on and off, settings, the guided turn-off, uninstall | Core |
| [Contact form](contact-form.md) | A form block with an inbox | Plugin |
| [Appointments](appointments.md) | Visitors book a time | Plugin |
| [Shop](shop.md) | Products, cart, checkout, orders | Plugin |

## AI

| Feature | What | Layer |
| --- | --- | --- |
| [AI assistants (MCP)](ai.md) | AI clients editing drafts, and reviewing what they changed | Core |

