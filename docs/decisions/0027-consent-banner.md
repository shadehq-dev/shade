# 0027 — A consent banner in core, for plugins

**Status: Accepted**

**Since then** (18 October 2026): analytics (0012) is the official plugin `analytics` ([0047](0047-site-as-a-frontend.md)).

## Context
Decision 0019 says anything that needs consent goes through a consent banner that core provides, but there was
none (known issue 2.9). SHADE's own parts need no consent:
- analytics set no cookies and keep nothing that identifies a visitor past the day (0012);
- the visitor-account cookie is strictly necessary for signing in.

Plugins are what could need consent: an embedded map or video, a chat widget, a marketing pixel. In October 2026
Dimitri chose a core banner that plugins register with, hidden while nothing needs consent.

## Decision
- **Plugins declare consent categories** in their manifest (`consent.categories`): a key, a label and a
  description, in Dutch and English. The site sees them as `<plugin>.<key>`, only for plugins that are on.
- **The site shows the banner only when there is at least one category**, never in the editor's preview. A site
  without such plugins has no banner and no banner script.
- **Nothing is allowed before the visitor chooses.** *Only necessary*, *Save choice* and *Allow all* sit side by
  side, with no pre-ticked boxes and no dark patterns. After choosing, a *Privacy settings* button reopens it.
- **The choice stays in the visitor's browser** (localStorage `shade-consent`), with the categories it covered;
  a new category asks again. Nothing is sent to the CMS, and no cookie is set.
- **Plugin scripts ask before loading**: `window.shadeConsent.has('<plugin>.<key>')`, and the `shade:consent`
  event on `document` (detail `{ granted }`) when the visitor chooses.
- Texts follow the page's language: Dutch on Dutch pages, English otherwise.

## Consequences
- Decision 0019's "consent banner provided by core" now exists; analytics stay outside it.
- No proof of consent is kept on the server. A plugin that needs proof (for example for marketing emails)
  records it itself; see known issue 2.8 for form consent.
- The first plugin with a category should add a browser test of its own use of the banner.
