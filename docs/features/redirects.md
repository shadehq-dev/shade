# Redirects

A redirect sends visitors who open an old address of the site to another address. SHADE keeps links working
when pages are renamed or item pages (such as posts) move: it adds those redirects by itself when the change is
published. Editors can add their own on the Redirects screen, and a plugin that is switched off can send its item
pages elsewhere for the time being. The static site turns every redirect into a small redirect page. Redirects are
a foundation service (decision [0012](../decisions/0012-foundation-services.md)).

## What users can do

Editors and admins:

- See every redirect of the site, newest first, 50 per page, and search them by either path.
- Add a redirect by hand: an old path on this site, where it goes (a path on this site or a full `http(s)` web
  address) and its type, 301 ("Moved for good") or 302 ("For now").
- Change a redirect by adding one again for the same old path: it replaces the existing one. There is no edit
  button.
- Remove any redirect, including automatic ones.

Automatically, without anyone asking:

- **Renamed pages**: when a published page goes live under a new slug, its old path redirects to the new one (301).
- **Moved addresses in any language**: after every publish of a page, or of an item in a collection with item
  pages, SHADE compares where each page and item page is now with where it was last public, per language. Each one
  that moved gets a 301 from its old path. This covers translated slugs (`/en/about-us` → `/en/about`), renamed
  posts, and an item template whose address changed (every post follows to the new address).
- **Back online under a new slug**: pages and items that went offline keep their last known path, so publishing
  them again under another slug also redirects the old path.
- **A path that is a page again** loses its redirect.

Admins, when switching off a plugin that has item pages:

- Choose an address (default `/`) that all of the plugin's public item pages, in every language, redirect to (302)
  while it is off. Switching the plugin on again removes exactly those redirects. See [../plugins.md](../plugins.md).

Visitors:

- Opening an old address takes them to the new one.

## Who may do it

| Action | Permission | Roles |
| --- | --- | --- |
| See the Redirects screen and list redirects | `redirects.read` | admin, editor |
| Add, replace and remove redirects | `redirects.manage` | admin, editor |
| Automatic redirects for renamed pages and moved addresses | none of its own: they follow `pages.publish` / the collection's publish permission | whoever may publish |
| Redirect a plugin's item pages when switching it off | `plugins.manage` | admin |
| Read every redirect for the site build | `pages.read` (the site's read token) | any role with `pages.read` |

The `ai` role has no redirect permissions, and `redirects.read` and `redirects.manage` are on the list of actions
that are never reachable over MCP (`MCP_FORBIDDEN_ACTIONS` in `shade/features/ai/server/mcp/tools.ts`).

## In the admin

**Redirects** in the sidebar (signpost icon, route `/redirects`; "Doorverwijzingen" in Dutch), shown to users with
`redirects.read`.

- Header: **New redirect** (only with `redirects.manage`) and a search field, "Search paths…".
- Intro line: "Old addresses that send visitors on. Renamed pages add theirs when published."
- Table columns: **From**, **To**, **Type** ("Moved for good (301)" or "For now (302)"), **Made by**, **Note** and
  **Created** (time ago). "Made by" is one of: "An editor", "Renamed page", "Moved item page", "Plugin switched
  off".
- **No page here** (a warning badge next to **To**): the target is a path of this site where no page is published
  (unpublished, deleted or mistyped), so visitors end on the not-found page. The redirect is kept; the editor
  publishes the page again or changes the target (decision 0012). Web addresses and `/account` (in any language)
  are never flagged.
- A pencil button on each row (only with `redirects.manage`) opens **Edit the redirect of {from}**: the same form with
  **From** locked; saving replaces the redirect of that path.
- A trash button on each row (only with `redirects.manage`) asks "Remove the redirect of {from}?" before removing.
- Empty list: "No redirects." Pagination below the table.

**New redirect** dialog: **From** ("The old address, a path on this site."), **To** ("A path on this site or a full
web address."), **Type** ("Moved for good (301)" or "For now (302)", default 301) and **Note** ("Optional: why it
exists, for other editors."), then **Save**. A **From** path where a published page lives is refused ("A published
page lives at this path: change or unpublish the page first"). The form checks
the input in the browser with the same schema as the server. After saving, a toast says "Redirect saved" and "The
site will rebuild."

The plugin turn-off dialog (Plugins screen) has the field "Send visitors of its {count} pages there instead", shown
when the plugin has public item pages, prefilled with `/` (decision 0011: a redirect home is better for visitors and
search engines than a not-found page), with the help text "Prefilled with the home page. A page of the site, e.g. /
or /shop, or a full web address. Temporary: switching the plugin on again removes these redirects. Empty: its pages
show the not-found page."

## On the website

- The site build (`apps/site/src/pages/[...slug].astro`) fetches every redirect through the SDK
  (`shade.redirects()`) and makes a static page at each old path with `Astro.redirect`, unless a published page
  lives at that path: **a page always wins over a redirect**.
- The build also writes `redirects.caddy` (`apps/site/src/pages/redirects.caddy.ts`, rules from
  `apps/site/src/lib/redirects.ts`): one `redir` per redirect, for the path with and without a trailing slash, with
  its 301 or 302. Both Caddyfiles import it (`apps/site/Caddyfile`, `apps/site/Caddyfile.runner`), so Caddy answers
  old addresses with a **real HTTP 301/302** before it looks for a file; the file itself answers 404. The runner
  reloads Caddy after switching to a new build, through Caddy's admin endpoint on `127.0.0.1:2019` (inside the
  container only). Paths or targets with spaces, quotes or `{` are left out of the rules (they still get the page).
- The page at the old path stays as a fallback (hosting without these Caddyfiles, the preview server): plain HTML
  with a `<meta http-equiv="refresh" content="0;url=…">`, `noindex`, a canonical link to the target and a
  "Redirecting from … to …" link.
- Changes to redirects reach the site with the next build: adding or removing one requests a deploy, and so does an
  automatic redirect made after a publish.

## Rules and limits

**Paths** (`RedirectPath`, `shade/features/redirects/shared/redirects.ts`):

- Start with `/`; no spaces, `?`, `#` or `%`; no `..` segment; at most 500 characters; trimmed.
- Written as visitors see them: `/café`, not `/caf%C3%A9`. The site build decodes the path it renders, so an encoded
  path stopped the whole build; the CMS refuses `%`, and the site skips any old row with one (both the redirect page
  and the Caddy rule). Non-ASCII paths work on the built site and in the Caddy rules (tested).
- Stored without a trailing slash (`/oud/` becomes `/oud`); `/` stays `/`.
- **To** may also be a full `http://` or `https://` URL of at most 2000 characters.
- Note: at most 200 characters.

**One redirect per old path.** Adding a redirect for a path that already has one replaces it (target, type, source
and note).

**No chains, no loops** (`putRedirect`):

- A path cannot redirect to itself (VALIDATION).
- If the target itself redirects somewhere, the new redirect goes straight to that final target (with
  `/a → /c` in place, adding `/z → /a` stores `/z → /c`).
- All redirects that pointed at the newly redirected path are pointed further: after `/a → /b` and `/b → /c`, the
  list holds `/a → /c` and `/b → /c`.
- When that happens because a plugin is switched off (its item pages redirected), each redirect pointed further
  remembers where it pointed (`repointed_from`); switching the plugin on again points it back at the item page.
- A redirect whose target already redirects back to its old path is refused (CONFLICT, "… already redirects to …").
- Renaming a page back to its old slug turns the redirect around: `/wie-we-zijn → /over-ons` replaces
  `/over-ons → /wie-we-zijn`.

**Conflicts with pages:**

- When a page or item page goes live at a path, any redirect from that path is deleted.
- An automatic redirect is not made if another page now lives at the old path.
- A hand-made redirect from a path where a published page lives is refused (VALIDATION). One made while no page
  lived there stays; the build skips it while a page lives there (the page wins).
- Unpublishing makes no redirect: the page keeps its last path, so publishing it later under another slug redirects
  (see above). Redirects that pointed at it are kept and flagged **No page here**.
- Deleting a page or item forgets its last paths (`public_paths`), since it can no longer move.

**Languages:** automatic redirects are tracked per page or item and per language (`<id>:<locale>`), so a changed
English slug redirects the English path only, and a post with a Dutch and an English page gets one redirect per
language. Hand-made redirects have no language: the editor types the full path, with its language prefix
(`/en/…`) where needed.

**Plugin redirects:** status 302, source `plugin`, note "Plugin {name} is off". An item page whose path equals the
chosen target is skipped. Switching the plugin on removes the redirects with that source and note.
The turn-off field is checked and normalised like any redirect target (`RedirectTarget`), so the comparison that
skips the target's own item page works on the normalised path. The redirects are written in the switch's own
transaction (switched off with them, or not at all); switching on removes them in its transaction and records one
`redirects.manage` entry.

**Audit:** hand-made additions and removals, automatic redirects and plugin redirects are recorded as
`redirects.manage`.

## For developers

- Feature folder: `shade/features/redirects/`
  - `shared/redirects.ts`: `RedirectPath`, `RedirectTarget`, `RedirectStatus`, `RedirectSource`
    (`manual`, `page`, `item`, `plugin`), `Redirect`, `CreateRedirectInput`, `RedirectListQuery`.
  - `server/redirects.ts`: `listRedirects`, `createRedirect`, `deleteRedirect` (services);
    `listPublicRedirects` (for the build); `putRedirect` and `clearRedirect` (helpers used inside other services'
    transactions); `pagePath(slug)`.
  - `server/paths.ts`: `followPublicPaths(ctx)`, the moved-address check. Runs as the system actor. Called by
    `publishPage` and `updatePageMeta` (when settings go live at once) in `shade/features/pages/server/pages.ts`,
    and by `publishEntry` in `shade/features/entries/server/collections.ts` for collections with item pages.
  - `server/redirects.sql.ts`: tables `redirects` (`from_path` unique, `to_path` indexed, `status`, `source`,
    `note`, `created_by`, `created_at`) and `public_paths` (`key` = `<id>:<locale>`, `path`, `updated_at`).
    Migration `shade/platform/db/migrations/0009_redirects.sql`.
  - `admin/pages/redirects.vue`, `admin/locales/{en,nl}.json`.
- Page renames: `followRename` in `shade/features/pages/server/pages.ts` (clears the redirect at the new path, adds
  one from the old slug).
- Plugins: `turnOffPlugin` (`redirectItemsTo`, `itemPagePaths`) in `shade/features/plugins/server/turn-off.ts`;
  removal on switch-on and `pluginRedirectNote` in `shade/features/plugins/server/plugins.ts`; input in
  `TurnOffPluginInput` (`shade/features/plugins/shared/plugins.ts`).
- API routes:
  - `GET /api/redirects` (query `page`, `perPage` ≤ 100, `search`), `POST /api/redirects` (201),
    `DELETE /api/redirects/:id` (204): `apps/admin/server/app/routes/admin/redirects.ts`.
  - `GET /api/public/redirects`: every redirect as `{ from, to, status }`, sorted by `from`
    (`apps/admin/server/app/routes/admin/read-api.ts`); SDK method `redirects()` in `shade/sdk/index.ts`.
- Permissions: `redirects.read`, `redirects.manage` in `shade/platform/actions.ts` and
  `shade/platform/permissions.ts`.
- Background: decisions [0012](../decisions/0012-foundation-services.md),
  [0011](../decisions/0011-switchable-plugins.md), [0021](../decisions/0021-posts-and-item-pages.md); see also
  [../architecture.md](../architecture.md) and [../plugins.md](../plugins.md).

## Tests

- `shade/features/redirects/server/redirects.test.ts` (Postgres): add, list, search and remove; trailing slash
  stripped; refusals for a path without `/`, with `?` or `%`, to itself, and for the `ai` role; a non-ASCII path;
  deploy requests; no chains and loops refused; a renamed page redirects and renaming back turns the redirect around;
  a redirect from a published page's path is refused; targets without a page are flagged and kept; a deleted page's
  `public_paths` rows go.
- `shade/features/redirects/server/paths.test.ts` (Postgres): a changed English slug redirects in its language and
  turns around when changed back; a renamed post redirects in both languages with source `item`; a template's new
  item address moves every post and re-points earlier redirects; a post taken offline and republished under
  another slug redirects.
- `shade/plugins/commerce/server/turn-off.test.ts` (Postgres): a switched-off shop's product pages redirect (302,
  both languages) and the redirects disappear when it is switched on, audited; a redirect that pointed at a product
  page leads home while the shop is off and to the product page again once it is on; no redirects without
  `redirectItemsTo`; a target that is not a redirect target is refused, and a trailing slash is normalised.
- `e2e/tests/redirects.spec.ts` (Playwright): add a redirect through the dialog (trailing slash stripped, "An
  editor", the translated type, **No page here**), edit its target and note, and remove it.
- `apps/site/src/lib/redirects.test.ts`: the Caddy rules, leaving out paths with `%`.
- `e2e/tests/plugins-commerce.spec.ts` (Playwright): the turn-off dialog's redirect field, the resulting 302 with
  source `plugin`, and its removal on switch-on.
- `e2e/site-tests/site.spec.ts` ("sends old addresses on"): on the built site, `/team` (seeded in
  `e2e/site-server.ts`) lands on `/over-ons`; "sends old addresses with unusual characters on": so does `/café`.
- `e2e/tests/zz-a11y.spec.ts`: accessibility check of the Redirects screen.

## Open points

None known.
