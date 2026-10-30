# 0013 — Website editing is an official plugin

**Status: Accepted** (21 October 2026; written 20 October 2026, names revised 21 October 2026). Consolidates the old records 0059 (website
editing as a plugin, with its "since then" note on read-model prefixes), old 0047 (points 1–2, the Preview address and
the reasoning on preview and deploys), old 0021 (posts and item pages), old 0008 (the layout), old 0042 section 1 (the
own-site switch), old 0043 point 3, old 0012's redirect notes, old 0018's built part (custom CSS), old 0049's amendment
and old 0044 point 9 as it bears on `website`.

*Amended* on 31 October 2026 (the account page as islands, layout plan step 2): the plugin gives four account starters (Sign in, Create account, New password, My account), each an interactive part using the account action, linking to the others' pages through link properties (`/account`, `/sign-up`, `/reset-password` by default). `account` is no longer a slug the site keeps for itself: the account is pages of the site.

*Amended* on 30 October 2026 (the site's header and footer as trees, Dimitri, 30 October 2026: trees, the menu stays content; one default, others a page picks, or none): headers and footers are trees in the plugin's collection `website-parts` (title, kind, default, content), built in the visual editor like a page and published like one, on their own Header and footer screen. One header and one footer are the defaults (a save check keeps one of each); a page's `layout` group picks another of the right kind, or none (`noHeader`, `noFooter`). What they show of the menu, the footer's columns, the social links and the copyright stays content on the Navigation and Footer screens, read by their loops through the plugin's data sources `website.navigation`, `website.cta`, `website.footer`, `website.social` and `website.footer-info`. A published page carries the header and footer it shows (`PublishedPage.header`, `.footer`, `PublishedPart`), and `/layout` gives a frontend's own pages the defaults (`PublishedLayout`, the read client's `layout()`). Their local styles are kept apart (`website_part_styles`), under the tree id `part-<id>`. Switching the plugin on makes the starting header and footer, as the built-in ones looked, published as the defaults; the screen makes them on a site that has none. Publishing a header or footer checks its accessibility alone; publishing a page checks it with the header and footer it shows ([0016](0016-accessibility-blocks-only-wcag-failures.md)). Point 3's navigation and footer entries stay, as content.

*Amended* on 30 October 2026 (docs cleanup, Dimitri, 30 October 2026): *Revisit when* no longer lists C5 bringing embeds and components (done).

*Amended* on 29 October 2026 (the plugins' starter components, Dimitri, 29 October 2026: keep core out): the website plugin accepts starter components from other plugins (`accepts: { starters }`, [0009](0009-the-sdk-contract-and-where-plugins-appear.md) point 21). The Components screen lists them beside its own with the plugin they come from; an admin adds one like any starter. A given starter is a component as data, its name starting with its plugin's (`appointments-booking`), its texts in English and Dutch, each of the site's languages taking its own or the English; it is checked as any component when added, never brings raw HTML, and its route calls name routes of plugins that are on. Components' client islands may call plugins' visitor routes (`visitorRoutes`).

*Amended* on 29 October 2026 (editor plan C9, Dimitri, 28 October 2026: "remove now, rebuild next" and the theme on the canvas): the theme screen previews the home page on the site's edit route (the canvas, [0021](0021-editing-over-the-real-frontend.md)): it sends the canvas the page's tree and, as the `styles` message, the web fonts, the theme's CSS and the site's styles compiled with the unsaved tokens as their theme variables (`createThemePreviewLink` gives a canvas link and the page's id). The layout preview link and its route are removed: the header and footer are edited without a live preview until they become trees. The publish check no longer treats a registered block as a code component. The appointments and commerce plugins' blocks (booking, staff, product grid, add to cart, cart, order status) are removed with the block system; the next step brings them back as starter components the plugins give the editor, and their site tests wait, skipped, for that.

*Amended* on 28 October 2026 (editor plan C5c, Dimitri, 28 October 2026): the last three old blocks come back as starter components. Search is a client island that searches the site's index and repeats over its results; Form is built from a published form of the form builder, chosen when it is added, its fields as elements with their texts in the site's languages, and sends to that form (added once per form, `form-contact`); the language switcher repeats over `page.languages`, the page's own language as text and the others as links named in their own language. The editor's data gives `page` and the published forms an island may send to.

*Amended* on 28 October 2026 (editor plan C5b, Dimitri, 28 October 2026): starter components and embeds. Thirteen of the old blocks come back as starter components (Section, Spacer, Columns, Grid, Text, Hero, Call to action, Features with Feature, FAQ with Question, Download, List, Cards, Account), which an admin adds to the library from the Components screen when they choose; once added each is an ordinary component, and a name the library already has is left alone. List and Cards loop over one data source, chosen when added, and are added once per source (`list-website-posts`). Search, Form and the language switcher wait for C5c, which gives islands what they need. Raw HTML embeds are a permission of their own, `website.embeds.manage`, admins only until C6's roles; anyone else saves a page or component with its embeds unchanged.

*Amended* on 28 October 2026 (editor plan C5a, Dimitri, 28 October 2026): the plugin keeps the component library (`website_components`, with labels, variants and a default variant; its components' own styles in `website_component_styles`). Admins make, change and remove components (`website.components.manage`); everyone who reads pages reads them (`website.components.read`), until C6's roles refine this. A component is built in the same visual editor as a page, on the Components screen. Removing a property, slot or variant, or changing a property's type, is refused while a page (its working copy, live version or a version waiting to be published) or another component uses it, naming where; removing a component is refused while used. Labels change freely; a property's name is its key, kept.

*Amended* on 28 October 2026 (item templates, after editor plan C4; Dimitri, 28 October 2026): an item template's tree binds to the item it is shown for. Its `entry` is the item, typed as its collection's data source types an item (its fields, `id` and `path`: `treeTypes(fields, itemSource)`), checked when it is saved and published; an item page gives the item's values as `PublishedPage.entry`, and the preview, the canvas and the editor's live values show the newest published item.

*Amended* on 29 October 2026 (editor plan C8, Dimitri, 29 October 2026): the AI's MCP tools reach the component library (`website_list_components`; instances, their properties, variants and slots through `website_add_node` and `website_update_node`), an element's own styles (`website_get_styles`, `website_set_element_style`) and a page's animations (`website_get_animations`, `website_set_animations`); the `ai` role holds `website.components.read`, `website.styles.read` and `website.styles.update`. Styles and animations go live with the next publish a person makes; the AI still never publishes. The editor checks a draft's accessibility on demand (`checkDraftAccessibility`, nothing stored) and publishes from its header.

*Amended* on 28 October 2026 (editor plan C3, Dimitri, 28 October 2026): pages are built from HTML elements, not blocks. A page's `content` is a tree field ([0014](0014-pages-are-a-typed-node-tree.md)) of elements and text, built in the website editor; a migration emptied the pages' blocks in every version (no site was live), keeping their titles, slugs and SEO. What only existed as blocks is gone from pages until C4 and C5 rebuild it as elements and components: forms, search, entry cards and lists, item templates' bound content, the language switcher, downloads and plugins' blocks. The Custom CSS field is removed with the blocks it styled (point 5); the style panel (C3) takes its place. The page tools for AI clients change pages node by node, and translate texts by node (`website_translate_texts`). The site writes the styles the last publish compiled (point 6) on every page.

*Amended* on 24 October 2026 (naming pull request 9, rebuild and build, [0004](0004-the-code-and-the-api.md) point 18): the plugin's deploys are its builds (Dimitri, 24 October 2026): the table `website_builds`, the actions `website.builds.read` and `website.builds.trigger`, the Builds screen (NL Builds) with "Rebuild now", `POST /api/plugins/website/builds/report`, the setting `buildHookUrl`; core's rebuild port is `ctx.rebuild`. Custom roles and audit entries that hold `website.deploys.*` keep it, as core never names a plugin's actions and a plugin's migration touches only its own tables; nothing is live, so at most an admin ticks the two again. The cited tests follow the code's names.

*Amended* on 24 October 2026 (naming pull request 11, the ports, [0004](0004-the-code-and-the-api.md) point 18): the accessibility check's thread entry is `dist/accessibility-thread.mjs` (was `accessibility-worker.mjs`), and the cited tests say thread for the check's worker thread.

## Context
SHADE runs underneath client systems ([0001](0001-what-shade-is.md)). It started as a website editor, and the website
was threaded through core: the AI tools edited pages and read the layout, delivery assembled the site data from the
layout and the theme, the plugin switch made redirects, and references and data tokens knew the pages table. The first
attempt to move the website out (old 0043 point 3, the first draft of old 0047) stopped there, so old 0047 kept pages,
blocks, layout, theme, redirects, preview and forms in core and only moved SHADE's own site and analytics out.

The cleanup that followed gave core front doors for references and paths ([0004](0004-the-code-and-the-api.md)), let
plugins add manifest parts and act as themselves ([0008](0008-one-capabilities-declaration.md),
[0009](0009-the-sdk-contract-and-where-plugins-appear.md)), keep collections with tables of their own and promise their
names, and made core store node trees ([0014](0014-pages-are-a-typed-node-tree.md)). What old 0047 found threaded
through became a handful of named dependencies, and website editing moved into a plugin (old 0059, built and accepted on
20 October 2026). Nothing was live: no instance stored pages, so the tables moved without a migration per instance.

What changed from the old records:
- Old 0059 said the plugin is "signed and installed as a package". Plugins are now trusted or untrusted
  ([0007](0007-trusted-and-untrusted-plugins.md)); `website` is a trusted plugin.
- Old 0059 point 2 listed the read models at `/api/v1/content/pages` and so on. Since its "since then" note (Dimitri:
  "prefix them") every plugin's read models sit under `/api/v1/content/<plugin>/…`. This record states the prefixed
  addresses only.
- Old 0021 made `posts` a collection on every instance, and old 0008 made navigation and footer core's singletons. Both
  are the plugin's collections now; an instance without the plugin has none of them.
- Old 0012 listed redirects as a foundation service with `redirects.read` and `redirects.manage`. They are the plugin's,
  with `website.redirects.read` and `website.redirects.manage`.
- Old 0059's review of 20 October found that the pages' publish and delete grants became the plugin's own collection
  actions (`collections.website-pages.publish` and so on); what a plugin may be granted is in
  [0008](0008-one-capabilities-declaration.md).
- **Names** (Dimitri, 21 October 2026; the glossary is shade-docs `content/3.developers/0.glossary.md`): the **content
  API** (was the read API) and its `read` manifest part (was the read-API slot); **manifest parts** (was slots);
  `content.read` (was `site.read`); `Published*` shapes (was `Public*`); **rebuild** (asking the frontends to build),
  **build** (what a frontend runs; it reports with `build.report`, was `deploy.report`), **build hook** (a frontend's
  webhook, was the deploy webhook), and "deploy" only for shipping a new SHADE image; `rebuild.request` (was
  `deploy.request`); the scheduled-publish schedule (was the schedules job); team members (was editors, except the
  `editor` role and the visual editor); user accounts (was visitor accounts). The plugin's builds were its deploys (the route
  `/api/plugins/website/deploys/report`, the actions `website.deploys.*`, the Deploys screen) until naming pull request
  9 ([0004](0004-the-code-and-the-api.md) point 18).
- **Forms** (Dimitri, 21 October 2026): core keeps only the forms intake; a forms plugin owns the form builder; this
  plugin only places a form on a page ([0010](0010-services-shade-gives-plugins.md)).
- The editor's own decisions (C1, C5, C6) were reserved as old numbers old 0066–old 0068. Under the new numbering each
  gets the next free number when it is decided: C1 is [0021](0021-editing-over-the-real-frontend.md), C6 is [0022](0022-what-each-editor-role-may-change.md)
  (29 October 2026: the pages' roles are this plugin's actions `website.pages.design` and `website.pages.build`, named
  through the manifest's `treeRoles`); C5 was recorded in the records it changed.

## Decision
1. **Website editing is the official plugin `website`**, in its own repository `shadehq-dev/shade-plugin-website`, in
   the SHADE workspace as `plugins/website` like the other official plugins. It is installed as a trusted plugin
   ([0007](0007-trusted-and-untrusted-plugins.md)) for clients with a site. A new instance has none
   ([0001](0001-what-shade-is.md)).
2. **Its collections**, with generated tables in its own migrations (`0000_website`), as commerce's are:
   - pages (`website-pages`), edited as entries with the blocks field's editor until the new editor (C1) lands;
   - navigation (`website-navigation`) and footer (`website-footer`), singletons: the header and footer of the site;
   - posts (`website-posts`): title, slug, date, summary, image, text and SEO (title, description, hidden from search
     engines), with item pages.

   Their permissions are the collections' own (`collections.website-pages.read`, `.publish`, …). The plugin's other
   actions are `website.theme.read`, `website.theme.update`, `website.styles.read`, `website.styles.update`,
   `website.redirects.read`, `website.redirects.manage`, `website.builds.read` and `website.builds.trigger` (its
   builds; `website.deploys.*` until naming pull request 9). The `editor` role gets the theme's and styles' read, redirects and builds
   by default; changing the theme and the styles is the admins'. Its `uses` (what its own reader reads,
   [0008](0008-one-capabilities-declaration.md)) are `content.read` (was `site.read`), `media.read` and the read action
   of each of its four collections.
3. **The layout.** There is no separate "Globals" concept. The header navigation and the footer are the plugin's
   navigation and footer entries, saved through the collection service like any singleton, with their version history,
   and read through the public shapes `NavigationContent` and `FooterContent` with `getPublishedLayout`
   (`plugins/website/server/layout.ts`; permission: the collection's read action, which the plugin's reader holds). What
   old 0008 removed stays removed: the `/globals` screens, `/api/globals/*`, the globals service and the `globals.*`
   actions. Layout changes are saved and published on their own, never together with a page. Until the new editor they
   are edited with the generic entry editor; the new editor edits them as component instances in the layout (editor
   plan). The AI can read the layout (`website_get_layout`) but never draft or publish it.
4. **Item templates and item pages.** A collection opts in with `itemPages: true`, which needs a slug field and
   `publicApi`; plugins do the same for theirs (commerce's products).
   - A page becomes a collection's template in its page settings (`templateFor`), with an address for the items
     (`itemPath`), translated like a slug: `nieuws` gives `/nieuws/<item slug>`, and in English `/en/news/<item slug>`.
     One template per collection.
   - The template page is not on the site itself, nor in the pages' data source (a template is a page of SHADE, not of
     the site), so a normal page can live at `/nieuws` (the overview). A page at the same path as an item wins.
   - Page slugs and item addresses may not start with what the site itself uses: `account`, `preview`, `pagefind`,
     `_astro` and `_server-islands` (`RESERVED_SLUGS` in `plugins/website/server/pages.ts`; old 0016).
   - Blocks on a template show the item's fields through bindings. Blocks inside a List on the template keep their
     bindings to the List's own items (only bindings outside Lists are bound to the item).
   - The read model builds an item page from the template with the item's values filled in, and lists item pages with
     the pages, so the site's routes, sitemap and search need nothing new. Its SEO comes from the item: its SEO group if
     it has one, else its title, first long text (as the description) and first image.
   - Items from a collection with a template carry their page's `path` in data sources, so cards link to them.
   - The template's preview shows the newest published item, and the live preview fragment binds the unsaved content to
     it (`page.item`, `bindTemplate`; shade-site's `preview/fragment.astro`).
   - Item pages of a plugin's collection leave the site while that plugin is off: their templates are skipped, so a
     build never trips over a collection it may not read ([0007](0007-trusted-and-untrusted-plugins.md)).
   - Core keeps the item paths of any collection through the paths registry (point 10).
5. **The theme.** The theme is a set of tokens (palette, type scale, spacing, radius, container width), kept in the
   plugin's own table. They are the default variables of the site's styles ([0015](0015-styles-and-interactions.md)):
   "variables first, classes on top". The Theme screen (admins) changes them. Its Custom CSS field went with the blocks
   in editor plan C3; the new editor gives no free CSS. The theme's web fonts are media the plugin uses beyond its
   collections (`mediaUsers`).
6. **The site's styles** ([0015](0015-styles-and-interactions.md)): one style sheet beside the trees.
   - Saving the sheet runs `validateStyles` and stores the copy it gives back, with the theme's tokens first. Saving a
     stale sheet stores no local styles of nodes that are gone.
   - Local styles are kept per tree (a page) and node. Saving a page removes, in the same transaction, the local styles
     of its nodes that are gone; deleting a page removes all of its own.
   - A node is gone when neither the page's working copy, its published version nor a version waiting to be published
     has it. A waiting version is one an open release, a pending schedule or a pending review keeps
     (`versionsAwaitingPublish`, [0012](0012-drafts-schedules-reviews-and-releases.md)), and it goes live as it was
     kept. Each of these reads the version again with the entry's row locked (`FOR SHARE`, against a save's
     `FOR UPDATE`), so a save either comes first and the version kept is its own, or waits and sees what keeps the
     version; one that finds a save came in between refuses with CONFLICT. So a draft never takes styling off the live
     site or off a version about to go live, and publishing removes what the new published version dropped and nothing
     else has.
   - Publishing a page compiles the sheet (`compileStyles`), last of its checks, and refuses one that doesn't compile.
7. **Accessibility on publish** ([0016](0016-accessibility-blocks-only-wcag-failures.md)).
   - Publishing a page runs `validateTree` against the component library as it is now, then `checkAccessibility` on the
     server in a worker thread with a 30-second budget, with the page, the library (its components by their trees; the
     registered blocks as code components, `code: true` from the registry), the styles and the site's languages.
   - Errors refuse the publish with their issues, whichever route publishes: the entry routes, releases, schedules and
     reviews (the AI never publishes). Each calls the plugin's checks as the plugin's code (`forPlugin`). Warnings are
     kept beside the page and shown in its accessibility panel.
   - A run past the budget, one that stopped (`internal`) and a worker that failed don't publish, and go to the error
     log ([0019](0019-errors-alerts-and-security-testing.md)).
   - At most two checks run at once in an API process, each worker with memory limits. A check waiting for its turn
     counts against its budget.
   - The worker run is a publish precheck (`publishPrechecks`). It runs before the publish's transaction (a release's:
     before its one transaction), on the version being published, so a slow check, or one waiting for a worker, holds no
     pooled connection and no row lock. In the transaction the page is checked against the library again. The precheck's
     result counts only while what it checked is what is published: core refuses with CONFLICT when the page was saved
     meanwhile (and the publish named no version); the plugin when its components, the styles it reads (the sheet's
     global parts and the local styles of the trees it renders, never another page's) or the languages changed.
   - The scheduled-publish schedule runs each due scheduled publish on the API's own pool, not in the schedule runner's
     transaction, so a later one's precheck never runs while an earlier publish's row locks are held.
8. **Redirects**, kept by hand and following moved addresses and the plugin switch.
   - One redirect per old path, normalised without a trailing slash, to a site path or a full http(s) URL, 301 or 302.
   - No chains: adding a redirect points older redirects past it, and loops are refused.
   - A page or item whose live address changes redirects its old path (301), unless something else is public there now;
     a path that is an address again keeps no redirect. This covers translated slugs, renamed posts, a template whose
     item address changed, and pages and items that come back online under a new slug. It follows core's
     `onAddressesMoved` (point 10).
   - A switched-off plugin's item pages redirect too, as the admin chose when switching it off (`onPluginSwitch`).
   - On the site, the build turns redirects into static redirect pages (`Astro.redirect` in the catch-all route); a page
     at the same path wins.
   - The Redirects screen, with `website.redirects.read` and `website.redirects.manage` (the `editor` role too, never
     the AI). Adding and removing one is audited and rebuilds the site.
9. **Builds and preview.**
   - The plugin's part of every rebuild calls the site's build hook and keeps its build log. The builder reports back
     with `build.report` (was `deploy.report`), using the site's build token
     (`POST /api/plugins/website/builds/report`; `…/deploys/report` until naming pull request 9).
   - The build hook is a secret setting of the plugin (it usually holds a token: stored encrypted, never sent to the
     browser). It may call public addresses, or the site runner's `/rebuild` on the internal network, nothing else.
     Empty means no builds are asked for.
   - The **Preview address** is a setting of the plugin: where the site's preview server answers
     (`<address>/preview?token=…`). A static site's own domain answers 404 for `/preview` (its Caddy sends drafts
     nowhere), so preview needs the preview server's address. Empty: the editor shows no live preview and says why.
     Whether preview and builds work depends on whether a site answers, not on a switch.
   - The admin may frame only the origins the plugins that are on name (`adminFrames`), here the Preview address.
10. **Its read models**, served through the content API under its own prefix: `/api/v1/content/website/pages`,
    `/pages/by-slug`, `/preview`, `/redirects`, `/theme.css` and `/styles.css`. Its keys of the site data (`GET
    /api/v1/content/site`) are `theme`, `fontFaces`, `navigation`, `footer`, `links` and `clientCss`. Nothing is live,
    so the old unprefixed addresses are gone without aliases.
11. **Its MCP tools**, safe for the AI, drafting only, from blocks only: `website_list_pages`, `website_get_page`,
    `website_get_layout`, `website_create_draft_page`, `website_add_block`, `website_update_block_props`,
    `website_move_block`, `website_remove_block_from_draft` and `website_translate_block`. A block edit given the
    version from `website_get_page` is refused when the draft changed since.
12. **Its admin parts**: the Theme, Redirects and Builds screens under its sidebar group "Site", dashboard
    widgets (pages, the site's builds) and the accessibility panel beside a page.
13. **The old visual editor is dropped, not moved**, with the layout's live preview editor. The new editor is built in
    the plugin (editor plan, track C): C1 canvas and transport over the real frontend, C2 structure, C3 style panel, C4
    data and logic, C5 components as data, C6 roles and locks enforced by the API, C7 interactions, C8 versions, reviews
    and publishing, C9 SHADE's site rebuilt on the new renderer. All of it is to be built.
14. **What core keeps**, for any collection and any plugin:
    - the node tree and the blocks field ([0014](0014-pages-are-a-typed-node-tree.md)); the forms intake
      ([0010](0010-services-shade-gives-plugins.md): the form builder goes to a forms plugin, and this plugin only
      places a form on a page); data sources ([0005](0005-collections-fields-languages-and-media.md));
    - the paths registry: where entries with an address live, for any collection, and where each was last public
      (`public_paths`, per language);
    - preview tokens and the preview bridge protocol;
    - the Site URL, which emails, CORS and user accounts need ([0017](0017-frontends-and-the-rendering-core.md));
    - user accounts, consent, privacy, retention and media;
    - the shapes SHADE's renderers read (`PublishedPage`, `PublishedSiteData`, was `PublicPage` and
      `PublicSiteData`; the layout's and the theme's), in the SDK.
15. **What core gives a plugin for this**, each through the SDK and in its contract
    ([0009](0009-the-sdk-contract-and-where-plugins-appear.md)):
    - **the content API's `read` manifest part** (was the read-API slot): a plugin's read models under
      `/api/v1/content/<plugin>/…`, a prefix core adds from the plugin's name, served like core's (a read or build
      token, the same limits, CORS and caching), and keys of the site data. A plugin named like one of core's read
      segments (`site`, `blocks`, `media`, `data`, `collections`, `plugin-sites`, `openapi.json`) serves no read models,
      and core's site keys are never a plugin's. Two plugins never meet on a route, since each has its own prefix; site
      keys are first come, first served.
      - A read model runs as the **plugin's reader** (`pluginReader`): the plugin's own actor, reading only. It reads
        what its `uses` list and what is published on the site, never writes, never another plugin's drafts, whoever's
        token called it.
      - It runs in a read-only transaction, which is its `ctx.db`, so not even SQL of its own made by mistake writes.
        Core runs a statement (`select 1`) right after `SET TRANSACTION READ ONLY`, before the read model's first, so
        that one can't turn writes back on.
      - The API sends a read model's own answer with its status only when that is a 2xx or a 4xx, with an allowed type,
        and with its own headers.
      - Core hard-codes no plugin's path: an untrusted plugin reads a read model by its path
        (`shade.content.read('/website/pages')`).
    - **the `paths` manifest part**: a plugin's address sources and item paths, counted while it is on. After a publish
      core compares where entries with an address are with where they were (`public_paths`), remembers it and fires
      **`onAddressesMoved`**.
    - **preview tokens per plugin** (`createPreviewToken`, `readPreviewToken`): signed with the API's secret, naming the
      plugin that made them. A token is read back only by that plugin, in code SHADE called as it.
    - **a rebuild target** (capability `rebuild`): a plugin's `rebuild` target runs once per burst of rebuild requests,
      after the other frontends' build hooks, as the plugin. What a target asks for itself is dropped, so rebuilds can't
      loop. `requestRebuild` asks for one after a change of the plugin's own and needs `rebuild.request` (was
      `deploy.request`) in the `uses` of the plugin's own actor (old 0059 made `deploy.request` grantable to plugins:
      [0008](0008-one-capabilities-declaration.md)).
    - smaller manifest parts: `saveChecks` (checks on saving a collection's entries, in the save's transaction, called
      as the plugin's code like `publishChecks`); `publishPrechecks` (a publish check's slow work, before the publish's
      transaction, on the version being published; its result reaches the check as `entry.prechecked`, and core refuses
      with CONFLICT when the entry was saved meanwhile); `mediaUsers`; `adminFrames`; the hook **`onPluginSwitch`**
      (fired after a plugin is switched, with where the admin sent its item pages while it is off); and a collection's
      `linkable`, `templates` and `dataBlocks` options.
    - **an accessibility check on the server**: `checkAccessibilityOnServer` with the API's worker
      (`dist/accessibility-thread.mjs`) and its budget; `@shadestack/a11y` is published with SHADE.
    - **the versions waiting to be published** (`versionsAwaitingPublish`).
16. **Core never names the plugin.** The three dependencies on the website's parts went first: the AI's page tools are
    the plugin's through the `mcp` manifest part; delivery gets the layout through the `read` manifest part; redirects
    follow the plugin switch through `onPluginSwitch`. The architecture test refuses any part of core named `pages`,
    `layout`, `theme`, `redirects` or `deploys`, and any import of one. `scripts/plugin-names.mjs` knows `website`;
    because it is an everyday word (Open Graph's `og:type`, "the website" in a sentence), it is flagged only as the
    plugin names itself: its namespaces (`website-…`, `website_…`, `website.…`) and its folder (`plugins/website`).
17. **The SDK keeps its promise** ([0009](0009-the-sdk-contract-and-where-plugins-appear.md)). The names that went with
    the website (`createRedirect`, `getPublicPage`, `listPublicPages`, `listPublicRedirects` in
    `@shadestack/plugin-sdk/testing`) stay, deprecated, and read the route of whichever plugin that is on serves it. The
    plugins' page hooks (`onPageSave`, `onPublish`, …) went with the pages part (a release note says so); an untrusted
    plugin's page hooks hear the entries of collections with an address (`linkable`).
18. **Tests.** Core's suite runs without the plugin, on the `entry-probe` fixture's collections (pages with blocks, a
    menu singleton with links, posts with item pages, and an address source). `shade-site`'s browser tests and the
    plugins' site tests install the plugin first (`siteE2eConfig(…, { plugins })`,
    `pluginSiteE2eConfig(…, { plugins })`), whose `e2e/site-seed.ts` makes the site's generic content.
19. **Moving tables.** Core's migration `0008_site_tables_to_a_plugin` dropped the pages, navigation, footer and posts
    tables, redirects, theme and deploys; the plugin's `0000_website` creates its own. No instance stored them, so there
    was no copy and no way back besides the backup taken before an update. This is the one-time exception to "releases
    only add" that [0002](0002-an-instance-anywhere-docker-runs.md) records. Once instances are live, moving tables
    between owners needs its own answer.

## Rejected alternatives
- **Website parts in core** (old 0047 points 1–2, and old 0043 point 3's first draft that stopped at the coupling).
  With the coupling gone, keeping them in core would make every instance carry a website it may never have, against
  [0001](0001-what-shade-is.md).
- **The "own website" switch** (old 0042 section 1): a site setting that hid theme, layout, redirects, preview and the
  site's builds on an instance without SHADE's site. What it really switched was preview and builds, and those depend
  on whether a site answers (the Preview address, the build hook), not on a switch. An instance without a site
  simply has no website plugin.
- **Moving the old visual editor into the plugin.** It is replaced by the new editor (editor plan); moving it would be
  work thrown away, and nothing live depends on it.
- **A separate "Globals" concept** for header and footer (old 0008): a second save and publish flow, with its own API
  shape and permissions, duplicating what the collection service does for every singleton. Team members see header and
  footer on every page, so editing them in place is clearer.
- **Unprefixed read models** (old 0059 point 2 before its "since then" note): read routes and site keys first come,
  first served, so a second plugin keeping a website (a shop's own pages) could clash. A prefix per plugin settles it
  for routes.
- **Core's own analytics, forms or the Astro site in this plugin** (old 0043 point 3's list): the forms intake stays in
  core because systems collect submissions too, and the form builder is a forms plugin of its own, so a site without
  this plugin can still show forms ([0010](0010-services-shade-gives-plugins.md)); analytics is its own plugin
  ([0018](0018-privacy-and-the-european-market.md)); SHADE's site is a frontend in its own repository
  ([0017](0017-frontends-and-the-rendering-core.md)).

## Threat model
Attackers: a plugin's code that uses what SHADE gives it (the SDK and the context it is called with), written with a bug
or carelessly (the website plugin's own included); a read or build token in a site's build; a team member with fewer
rights than the website's screens need; the AI tools writing what a prompt injection asked for; and anyone who can make
a page publish (a release, a scheduled publish, a review).

Not an attacker these checks can stop: trusted code ([0007](0007-trusted-and-untrusted-plugins.md)) that sets out to get
around them. It runs in the API's process and can reach what the process can (the database's own connection, the app
secret that signs preview tokens, core's rebuild port (`ctx.rebuild`) on every context), so the rows on preview tokens
and rebuilds hold for code that goes through the SDK (`createPreviewToken`, `readPreviewToken`, `requestRebuild`).
Against such code the defence is who may make a plugin trusted (a trusted key or the approval flow) and the review
before that.

| Threat | Defence | Proven by |
| --- | --- | --- |
| A read model writing, or reading drafts it shouldn't, with an admin's token | Read models run as the plugin's reader: its own actor, reading only, with its `uses` and the site's published content, whoever called; in a read-only transaction, so its own SQL on `ctx.db` doesn't write; core runs `select 1` right after `SET TRANSACTION READ ONLY`, so the read model's first statement can't set it back | `read-api.test.ts`: "runs a read model as the plugin's reader, whoever's token calls it", "runs a read model and a site part in a read-only transaction, so not even its own SQL writes", "keeps the transaction read-only when the read model's first statement asks for read-write" |
| A read model's answer redirecting a site's build, or passing headers of its own | Only an allowed type and a 2xx or 4xx status are sent, with the API's own headers | `plugin-read.test.ts`: "answers JSON and its own allowed answers…", "never sends on a redirect, another status or a type off the allow-list" |
| A plugin taking over core's read routes or site keys, or another plugin's | Each plugin's routes are under its own prefix; a plugin named like a core segment serves none; core's site keys and a second claimant of a site key are refused at validation and at load | `read-api.test.ts`: "refuses core's read routes and site keys, and paths it can't serve", "refuses a second plugin on the same site key" |
| A switched-off plugin still serving the site | Read models, site parts and address sources count only while their plugin is on | `read-api.test.ts`: "needs content.read, and serves nothing while the plugin is off"; `moves.test.ts`: "counts a plugin's sources only while the plugin is on" |
| One plugin reading another's preview links through the SDK | A preview token names the plugin that made it and is read back only by it, in code SHADE called as it | `preview.test.ts`: "gives a token back only to the plugin that issued it, and only to code SHADE called as that plugin" |
| A public route rebuilding the site on every call | `requestRebuild` needs `rebuild.request` (was `deploy.request`) in `uses` for the plugin's own actor; a read token asks for nothing; bursts are gathered (also for a request on `ctx.deploy` itself, past the SDK) | `rebuild.test.ts`: "needs deploy.request in the uses of the plugin's own actor, and refuses a read token and no actor"; `frontends.test.ts`: "calls the frontends' webhooks, then each plugin's rebuild target that is on, once per burst (decision 0013)" |
| A rebuild target making the site rebuild forever | What a rebuild target asks for itself (`requestRebuild`, `ctx.rebuild.request`) is dropped | `frontends.test.ts`: "never takes a rebuild asked for from inside a rebuild target, so a target can't make rebuilds loop" |
| The build hook reaching into the server's network | Only public addresses, or the site runner's `/rebuild`; a refused one is logged as a failed build | `plugins/website/server/builds.test.ts`: "calls an internal address only for the site runner's /rebuild" |
| A forged build report | Only the site's build token reports (`build.report`); a read token or a session is refused | `plugins/website/server/builds.test.ts`: "records the build report on the builds sent before the build started"; `plugins/website/e2e/website.spec.ts`: "takes build reports from the site's build token only" |
| A page published with an accessibility error, or past the check | The publish check runs on every publish route, as the plugin's code, in a worker with a budget; errors, a timeout, a failed worker or an `internal` stop refuse with VALIDATION and go to the error log | `plugins/website/server/accessibility.test.ts`: "refuses a page with an accessibility error, with its issues", "refuses a run past its budget, or one that failed, and writes it to the error log", "refuses with VALIDATION and writes the error log when core's own route publishes, not only the plugin's code"; `save-checks.test.ts`: "runs a publish check as its plugin's code too, with the caller's actor, from core's context"; core's `accessibility.test.ts`: "stops a thread past its budget, and says so", "says a thread failed when it throws, exits without an answer, or answers with no report" |
| Slow checks holding up every publish, or the server | The check runs before the styles compile (the styles' row is locked only for its upsert); at most two workers at once, each with memory limits | `plugins/website/server/accessibility.test.ts`: "holds nothing other publishes need while a page's check runs…"; core's `accessibility.test.ts`: "runs at most maxThreads checks at once…", "gives each thread limits on its memory" |
| A check waiting for a worker holding a pooled connection and the page's row lock (or a release's) for up to 30 seconds, so publishes queue and run out of connections | The worker run is a publish precheck, before the publish's transaction (and a release's), on the version being published; in the transaction only the version (core: CONFLICT when saved meanwhile) and the check's input (the plugin: CONFLICT when components, the styles it reads or languages changed) are compared; the scheduled-publish schedule publishes each due one on the API's pool | `publish-prechecks.test.ts`: "runs before the publish's transaction, on the version being published, …", "lets the entry save while its precheck runs, then refuses with CONFLICT; …", "prechecks each item of a release before the release's transaction, …", "runs a due schedule's precheck after the schedules before it committed, never inside the schedules job's transaction"; `plugins/website/server/accessibility.test.ts`: "checks a page before its publish locks anything: …", "uses a precheck's result only for what it checked, …" |
| A release (or any publish) refused for ever because another page's local styles changed while its check ran | The check's input, and so what is compared, holds only the styles the page reads: the sheet's global parts and the local styles of its own tree and its components' | `plugins/website/server/accessibility.test.ts`: "compares only the styles a page reads: …"; `plugins/website/e2e/website.spec.ts`: "publishes a release of two pages when the first one dropped a styled node" |
| A page whose component changed under it | `validateTree` against the library as it is now, before the check | `plugins/website/server/accessibility.test.ts`: "refuses a page whose component changed in the library since it was saved" |
| Styles that inject CSS | Saving validates against the allow-list; publishing compiles and refuses a stored sheet that doesn't (written past the gate) | `plugins/website/server/styles.test.ts`: "stores what validation gives back…", "compiles the styles when a page is published, and refuses styles that don't compile" |
| A node's local styles reattached to a new node with its id | Saving a page removes its gone nodes' local styles in the save's transaction; saving the sheet stores none of nodes that are gone; deleting a page removes its own | `plugins/website/server/styles.test.ts`: "removes a node's local styles when a saved page no longer has it…", "stores no local styles of nodes a page doesn't have…", "removes a page's local styles with the page" |
| A draft (an AI's included) taking styling off the live site | A node is gone only when neither the working copy nor the published version has it; publishing removes what it dropped | `plugins/website/server/styles.test.ts`: "keeps the local styles of a node the live page still has when a draft removes it, until it is gone from both" |
| A later draft taking styling off a version waiting to go live (in a release, a scheduled publish or a review) | A waiting version counts as shown too (`versionsAwaitingPublish`), on saving a page, saving the sheet and publishing; each reads it again with the entry's row locked (`FOR SHARE` against the save's `FOR UPDATE`) and refuses with CONFLICT when a save came in between | `plugins/website/server/styles.test.ts`: "keeps the local styles of a node a version waiting to be published has (a review, a release, a schedule), until nothing holds it"; `waiting.test.ts`: "names the versions an open release, a pending schedule and a pending review hold, and none once they are done", "leaves out unpublishing: …", "never keeps a version a save is replacing: …" |
| A save check's write surviving a refused save | Save checks run in the save's transaction | `save-checks.test.ts`: "undoes what a check wrote when the save is refused" |
| A page hiding the account page, the preview, search or the islands' path | Slugs and item addresses may not start with the site's own segments (`RESERVED_SLUGS`) | `plugins/website/server/read.test.ts`: "keeps page and item addresses apart from the languages, the site and each other"; `plugins/website/e2e/website.spec.ts`: "edits pages as entries of its collection, with the site's own paths kept free" |
| The admin framing another origin | `frame-src` holds only http(s) origins the plugins that are on name, asked as each plugin | `admin-parts.test.ts`: "takes the origins that the plugins that are on name, asked as each plugin, and only http(s) origins" |
| The AI publishing or deleting through a plugin's tools, or editing the layout | MCP never reaches a collection's publish or delete, a plugin's included; the page tools draft only, blocks only; the layout is read only | `tools.test.ts`: "never lets MCP publish or delete entries of any collection, a plugin's too"; `plugins/website/server/mcp.test.ts`: "creates an unpublished page, from blocks only", "never publishes, and reaches neither the layout's writes nor another role's actions" |
| A data token reaching pages | Data tokens refuse collections whose entries have an address (`linkable`) | `data.test.ts`: "needs collections for a data token, and only for a data token" |
| Redirect chains and loops | Every redirect points at a final target; a loop is refused | `plugins/website/server/redirects.test.ts`: "never makes chains or loops" |
| Core growing a website part again, or naming the plugin | The architecture test and the plugin names rule | `architecture.test.ts`: "has none of the website's parts and imports none"; `plugin-names.test.ts` |
| The editor's saves (C1 on) carrying more than elements, text, If, Each and bindings, a binding reading what the page can't, or a role lifting a lock in the browser only | The tree field's check refuses components and embeds until C5 passes their lookups, and checks bindings against `treeTypes` (C4a, [0014](0014-pages-are-a-typed-node-tree.md)); the publish check again; locks enforced by the API (C6) | `shade/features/entries/server/tree-field.test.ts`: "refuses what a page built from elements can't hold …"; `shade/features/data/server/sources.test.ts`: "types what a tree field's bindings read …"; `plugins/website/server/data.test.ts`; locks: to be built (C6) |

Not covered here: the component library's own screens (C5). A due schedule publishes in its own transaction and is
marked done after it: a process that stops between the two publishes the same version again a minute later, which
changes nothing. Redirects that fail to follow a plugin switched off: `onPluginSwitch` runs after the switch's
transaction, so when the website plugin's redirects can't be written the plugin is off without them, and the hook's
error goes to the error log.

## Consequences
- An instance without the plugin has no pages, layout, theme, posts or redirects. Its content API answers the site data
  without them, and `/api/v1/content/website/pages` is 404.
- Plugins whose pages are the website's (commerce's item pages, appointments' booking block on a page) install it in
  their tests; their own code names no collection of it.
- Data tokens never reach entries with an address of their own (`linkable`), as they never reached pages.
- `GET /api/v1/content/site` takes a plugin's keys as it gives them, checking the shapes SHADE's renderers read. The
  stricter check the old globals service ran before publishing is gone; the plugin's navigation and footer definitions
  must keep matching `NavigationContent` and `FooterContent`.
- The site runner reports builds (`build.report`) to `/api/plugins/website/builds/report`.
- An instance with SHADE's site sets two addresses in the plugin (the Preview address, the build hook) beside the
  Site URL in core; one without a site sets none and loses nothing.
- The old visual editor's browser tests went with it; the blocks' translations, comparisons and data blocks keep their
  unit tests in core.
- Scheduled publishing, custom roles, reviews and releases ([0006](0006-accounts-roles-and-permissions.md),
  [0012](0012-drafts-schedules-reviews-and-releases.md)) work on the plugin's collections as on any other.

## Revisit when
- An instance is live: moving tables between owners, or converting stored data, needs a migration path of its own.
- A second plugin keeps a website (a shop's own pages): read routes are already per plugin, but site keys are first
  come, first served; a namespace for site keys would be the answer.
- A site needs layout content that varies per page section (several menus): regular collections or components, not more
  singletons.
