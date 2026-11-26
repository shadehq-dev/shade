# 0013 — Website editing is an official plugin

**Status: Accepted** (21 October 2026). Built, except publishing the plugin's package to npm, which waits for the
release job, and its server entry for the WordPress importer (both point 20). Consolidates the old records 0059
(website editing as a plugin, with its "since then" note on read-model prefixes), old 0047 (points 1–2, the Preview
address and the reasoning on preview and deploys), old 0021 (posts and item pages), old 0008 (the layout), old 0042
section 1 (the own-site switch), old 0043 point 3, old 0012's redirect notes, old 0018's built part (custom CSS, since
removed), old 0049's amendment and old 0044 point 9 as it bears on `website`.

## Context
SHADE runs underneath client systems ([0001](0001-what-shade-is.md)). It started as a website editor, and the website
was threaded through core: the AI tools edited pages and read the layout, delivery assembled the site data from the
layout and the theme, the plugin switch made redirects, and references and data tokens knew the pages table. The first
attempt to move the website out (old 0043 point 3, the first draft of old 0047) stopped there, so old 0047 kept pages,
blocks, layout, theme, redirects, preview and forms in core and only moved SHADE's own site and analytics out.

The cleanup that followed gave core front doors for references and paths ([0004](0004-the-code-and-the-api.md)), let
plugins add manifest parts and act as themselves ([0008](0008-one-capabilities-declaration.md),
[0009](0009-the-sdk-contract-and-where-plugins-appear.md)), keep collections with tables of their own and promise their
names, and let core keep node trees in fields a plugin checks ([0014](0014-pages-are-a-typed-node-tree.md)). What
old 0047 found threaded through became a handful of named dependencies, and website editing moved into a plugin (old
0059, built and accepted on 20 October 2026). Nothing was live: no instance stored pages, so the tables moved
without a migration per instance.

The block editor was then replaced by a visual editor over the real frontend (the website editor plan, track C, C1 to
C9): pages are trees of HTML elements and components, not lists of blocks.

What changed from the old records:
- Old 0059 said the plugin is "signed and installed as a package". Plugins are now trusted or untrusted
  ([0007](0007-trusted-and-untrusted-plugins.md)); `website` is a trusted plugin.
- Old 0059 point 2 listed the read models at `/api/v1/content/pages` and so on. Since its "since then" note (Dimitri:
  "prefix them") every plugin's read models sit under `/api/v1/content/<plugin>/…`. This record states the prefixed
  addresses only.
- Old 0021 made `posts` a collection on every instance, and old 0008 made navigation and footer core's singletons. Both
  are the plugin's collections now; an instance without the plugin has none of them.
- Old 0008 edited the header and footer as the navigation and footer entries. They are trees of their own now, built in
  the visual editor (point 3); the navigation and footer entries stay as the content they show.
- Old 0012 listed redirects as a foundation service with `redirects.read` and `redirects.manage`. They are the plugin's,
  with `website.redirects.read` and `website.redirects.manage`.
- Old 0018's Custom CSS field went with the blocks it styled; the style panel and the site's styles
  ([0015](0015-styles-and-interactions.md)) take its place. The new editor gives no free CSS.
- Old 0059's review of 20 October found that the pages' publish and delete grants became the plugin's own collection
  actions (`collections.website-pages.publish` and so on); what a plugin may be granted is in
  [0008](0008-one-capabilities-declaration.md).
- **Names** (Dimitri, 21 October 2026; the glossary is shade-docs `content/1.start/3.glossary.md`): the **content
  API** (was the read API) and its `read` manifest part (was the read-API slot); **manifest parts** (was slots);
  `content.read` (was `site.read`); `Published*` shapes (was `Public*`); **rebuild** (asking the frontends to build),
  **build** (what a frontend runs; it reports with `build.report`, was `deploy.report`), **build hook** (a frontend's
  webhook, was the deploy webhook), and "deploy" only for shipping a new SHADE image; `rebuild.request` (was
  `deploy.request`); the scheduled-publish schedule (was the schedules job); team members (was editors, except the
  `editor` role and the visual editor); user accounts (was visitor accounts); the plugin's builds (were its deploys).
- **Forms** (Dimitri, 21 October 2026): the forms plugin owns the form builder and the intake (since 18 November 2026,
  batch E3a; first only the builder); this plugin only places a form on a page ([0010](0010-services-shade-gives-plugins.md)).
- The editor's own decisions (C1, C5, C6) were reserved as old 0066 to old 0068. C1 is
  [0021](0021-editing-over-the-real-frontend.md), C6 is [0022](0022-what-each-editor-role-may-change.md); C5 was
  recorded in the records it changed.

## Decision
1. **Website editing is the official plugin `website`**, in its own repository `shadehq-dev/shade-plugin-website`, in
   the SHADE workspace as `plugins/website` like the other official plugins. It is installed as a trusted plugin
   ([0007](0007-trusted-and-untrusted-plugins.md)) for clients with a site. A new instance has none
   ([0001](0001-what-shade-is.md)).
2. **Its collections**, with generated tables in its own migrations (`0000_website` and after), as commerce's are:
   - pages (`website-pages`): title, slug, SEO, the content as a json field the plugin checks (`website:tree`)
     ([0014](0014-pages-are-a-typed-node-tree.md)), the header and footer it shows (`layout`), and item template
     settings (`templateFor`, `itemPath`); built in the visual editor;
   - headers and footers (`website-parts`): title, kind, whether it is the default, and the content as a json field
     the plugin checks (`website:tree`) (point 3);
   - navigation (`website-navigation`) and footer (`website-footer`), singletons: the content the header and footer
     show;
   - posts (`website-posts`): title, slug, date, summary, image, text and SEO (title, description, hidden from search
     engines), with item pages;
   - the theme (`website-theme`), a hidden singleton: its tokens as a json field the plugin checks (`website:theme`,
     point 5), edited on the Theme screen.

   Their permissions are the collections' own (`collections.website-pages.read`, `.publish`, …). The plugin's other
   actions are `website.pages.design` and `website.pages.build` (who may change what on a page,
   [0022](0022-what-each-editor-role-may-change.md)),
   `website.styles.read`, `website.styles.update`, `website.components.read`, `website.components.manage`,
   `website.embeds.manage`, `website.redirects.read`, `website.redirects.manage`, `website.builds.read` and
   `website.builds.trigger`. The `editor` role gets designing and building pages, the theme's and styles' read, the
   component library's read, redirects and builds by default; changing and publishing the theme, changing the styles
   and the library, and raw HTML embeds, are the admins'. The `ai` role gets designing and building pages, the
   library's read and the styles' read and update. Its `uses` (what its own reader reads,
   [0008](0008-one-capabilities-declaration.md)) are `content.read`, `media.read` and the read action of each of its
   six collections.
3. **The layout.** There is no separate "Globals" concept. The site's headers and footers are trees in the collection
   `website-parts`, built in the visual editor like a page and published like one, on their own Header and footer
   screen.
   - One header and one footer are the defaults (a save check keeps one of each). A page's `layout` group picks
     another of the right kind, or none (`noHeader`, `noFooter`).
   - What they show of the menu, the footer's columns, the social links and the copyright is content on the
     Navigation and Footer screens: the navigation and footer entries, saved through the collection service like any
     singleton, with their version history. The headers and footers read it through their loops over the plugin's data
     sources `website.navigation`, `website.cta`, `website.footer`, `website.social` and `website.footer-info`.
   - A published page carries the header and footer it shows (`PublishedPage.header`, `.footer`, `PublishedPart`), and
     `/layout` gives a frontend's own pages the defaults (`PublishedLayout`, the read client's `layout()`). Their local
     styles are kept apart (`website_part_styles`), under the tree id `part-<id>`.
   - Switching the plugin on makes the starting header and footer, published as the defaults; the screen makes them on
     a site that has none.
   - What old 0008 removed stays removed: the `/globals` screens, `/api/globals/*`, the globals service and the
     `globals.*` actions. Layout changes are saved and published on their own, never together with a page. The AI can
     read the layout (`website_get_layout`) but never draft or publish it.
4. **Item templates and item pages.** A collection opts in with `itemPages: true`, which needs a slug field and
   `publicApi`; plugins do the same for theirs (commerce's products).
   - A page becomes a collection's template in its page settings (`templateFor`), with an address for the items
     (`itemPath`), translated like a slug: `nieuws` gives `/nieuws/<item slug>`, and in English `/en/news/<item slug>`.
     One template per collection.
   - The template page is not on the site itself, nor in the pages' data source (a template is a page of SHADE, not of
     the site), so a normal page can live at `/nieuws` (the overview). A page at the same path as an item wins.
   - Page slugs and item addresses may not start with what the site itself uses: `preview`, `pagefind`, `_astro` and
     `_server-islands` (`RESERVED_SLUGS` in `plugins/website/server/pages.ts`; old 0016). The account is pages of the
     site, built from the account starters (point 13).
   - A template's tree binds to the item it is shown for: its `entry` is the item, typed as its collection's data source
     types an item (its fields, `id` and `path`: the plugin's `treeTypes(fields, itemSource)`), checked when it is
     saved and published. A loop inside it binds to its own items.
   - The read model builds an item page from the template with the item's values (`PublishedPage.entry`), and lists
     item pages with the pages, so the site's routes, sitemap and search need nothing new. Its SEO comes from the item:
     its SEO group if it has one, else its title, first long text (as the description) and first image.
   - Items from a collection with a template carry their page's `path` in data sources, so cards link to them.
   - The template's preview, the canvas and the editor's live values show the newest published item.
   - Item pages of a plugin's collection leave the site while that plugin is off: their templates are skipped, so a
     build never trips over a collection it may not read ([0007](0007-trusted-and-untrusted-plugins.md)).
   - Core keeps the item paths of any collection through the paths registry (point 14).
5. **The theme.** The theme is a set of tokens (palette, type scale, spacing, radius, container width), kept as the
   `website-theme` entry (point 2), so it has drafts, versions, a history and a publish like any entry
   ([0012](0012-drafts-schedules-reviews-and-releases.md)); `ThemeTokens` stays the guard against injection in the
   field check, and its save and publish checks want each web font to be a WOFF2 file and the consent banner's
   colours to keep their contrast with the styles. A theme publish runs after core locks the entry's row and takes the
   styles' row shared first, while a styles save reads the published theme, so the two never both pass a contrast
   check the other breaks. They are the default variables of the site's styles ([0015](0015-styles-and-interactions.md)):
   "variables first, classes on top". The Theme screen (admins) changes them, and previews the home page on the site's
   edit route (the canvas, [0021](0021-editing-over-the-real-frontend.md)): it sends the canvas the page's tree and, as
   the `styles` message, the web fonts, the theme's CSS and the site's styles compiled with the unsaved tokens as their
   theme variables (`createThemePreviewLink`). The theme's web fonts are media the plugin uses beyond its collections
   (`mediaUsers`). The theme is the plugin's alone: its schema (`ThemeTokens`, with `WebFont` and `DEFAULT_THEME`)
   is in its `shared/theme.ts`, and core keeps no theme setting, shape or default (Dimitri, 7 November 2026: "a
   frontend without the website plugin should already have its own styling and theme"). The theme as CSS
   (`themeToCss`, `fontFacesCss`) is `@shadestack/styles`', beside the theme as variables, for every frontend that
   renders a site the plugin keeps.
6. **The site's styles** ([0015](0015-styles-and-interactions.md)): one style sheet beside the trees.
   - Saving the sheet runs `validateStyles` and stores the copy it gives back, with the theme's tokens first. Saving a
     stale sheet stores no local styles of nodes that are gone.
   - Local styles are kept per tree (a page, a header or footer, a component) and node. Saving a page removes, in the
     same transaction, the local styles of its nodes that are gone; deleting a page removes all of its own.
   - A node is gone when neither the page's working copy, its published version nor a version waiting to be published
     has it. A waiting version is one an open release, a pending schedule or a pending review keeps
     (`versionsAwaitingPublish`, [0012](0012-drafts-schedules-reviews-and-releases.md)), and it goes live as it was
     kept. Each of these reads the version again with the entry's row locked (`FOR SHARE`, against a save's
     `FOR UPDATE`), so a save either comes first and the version kept is its own, or waits and sees what keeps the
     version; one that finds a save came in between refuses with CONFLICT. So a draft never takes styling off the live
     site or off a version about to go live, and publishing removes what the new published version dropped and nothing
     else has.
   - Publishing a page compiles the sheet (`compileStyles`), last of its checks, and refuses one that doesn't compile.
     The site writes the styles the last publish compiled on every page.
   - A page's or a header's or footer's own styles and animations go live with it, and only then. The sheet a
     publish compiles holds each page's and part's own styles as that page or part last published them. A change of
     them saves a new version of the page or part, carrying a mark of them (its `design` field), so it shows as
     unpublished changes and in the history, and needs the page's update action. Publishing a version that carries the
     current mark puts them live; an older version (through a release, a schedule or any other way to publish) keeps
     those the page had live. Versions keep the mark, not the styles: restoring an old version restores its content
     only. Classes, variables, breakpoints and components' own styles are the site's design and go live with the next
     publish of anything.
7. **Accessibility on publish** ([0016](0016-accessibility-blocks-only-wcag-failures.md)).
   - Publishing a page runs `validateTree` against the component library as it is now, then `checkAccessibility` on the
     server in a worker thread with a 30-second budget, with the page and the header and footer it shows, the library
     (its components by their trees), the styles and the site's languages. Publishing a header or footer checks it
     alone.
   - Errors refuse the publish with their issues, whichever route publishes: the entry routes, releases, schedules and
     reviews (the AI never publishes). Each calls the plugin's checks as the plugin's code (`forPlugin`). Warnings are
     kept beside the page and shown in its accessibility panel. The editor checks a draft on demand
     (`checkDraftAccessibility`, nothing stored).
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
   - Beside it, a search engine lint (`seoWarnings`) on the page's saved fields: no meta description, a title (its SEO
     title, else its title) another page's working copy has too, noindex on, and a canonical address other than its
     own, on this site or another. Warnings only, never refusing a publish, and worked out when asked, never stored: the
     editor's accessibility panel lists them with each check, and `website_check_publish` gives them. A page without an
     h1 is the accessibility check's (`heading-missing`), not repeated.
8. **Redirects**, kept by hand and following moved addresses and the plugin switch.
   - One redirect per old path, normalised without a trailing slash, to a site path or a full http(s) URL, 301 or 302.
   - No chains: adding a redirect points older redirects past it, and loops are refused.
   - A page or item whose live address changes redirects its old path (301), unless something else is public there now;
     a path that is an address again keeps no redirect. This covers translated slugs, renamed posts, a template whose
     item address changed, and pages and items that come back online under a new slug. It follows core's
     `paths.addresses.moved` (point 15).
   - A switched-off plugin's item pages redirect too, as the admin chose when switching it off (`plugins.plugin.switched`).
   - On the site, the build turns redirects into static redirect pages (`Astro.redirect` in the catch-all route); a page
     at the same path wins.
   - The Redirects screen, with `website.redirects.read` and `website.redirects.manage` (the `editor` role too, never
     the AI). Adding and removing one is audited and rebuilds the site.
9. **Builds and preview.**
   - The plugin's part of every rebuild calls the site's build hook and keeps its build log. The builder reports back
     with `build.report`, using the site's build token (`POST /api/plugins/website/builds/report`).
   - The build hook is a secret setting of the plugin (it usually holds a token: stored encrypted, never sent to the
     browser). It may call public addresses, or the site runner's `/rebuild` on the internal network, nothing else.
     Empty means no builds are asked for.
   - The **Preview address** is a setting of the plugin: where the site's preview server answers. A static site's own
     domain answers 404 for `/preview` (its Caddy sends drafts nowhere), so preview and the editor's canvas need the
     preview server's address. Empty: the editor shows no canvas and says why. Whether preview and builds work depends
     on whether a site answers, not on a switch.
   - The admin may frame only the origins the plugins that are on name (`adminFrames`), here the Preview address.
10. **Its read models**, served through the content API under its own prefix: `/api/v1/content/website/pages`,
    `/pages/by-slug`, `/preview`, `/canvas` (a draft with its tree for the editor's canvas), `/layout`, `/redirects`,
    `/theme.css` and `/styles.css`. Its keys of the site data (`GET /api/v1/content/site`) are `theme`, `fontFaces`,
    `navigation`, `footer` and `links`; core's site data types the last three and passes the theme's keys as the plugin
    gives them. The theme in the site data, `/theme.css`, SHADE's own link page, the social image and the styles a
    publish compiles is the theme's published version (the plugin's defaults before its first publish); the Theme
    screen, the visual editor and its canvas show the draft. A published page gives its tree (`PublishedPage.tree`), its own field values (`PublishedPage.entry`),
    the components it uses (`PublishedPage.components`) and its header and footer. These shapes (`PublishedPage`,
    `PublishedPart`, `PublishedLayout`, `PublishedComponent`, and `PublishedTheme` for the theme's keys) are
    `@shadestack/render`'s, beside the renderer that reads them: the plugin gives them and every frontend reads them,
    and both already depend on it, while core serves the plugin's read models without knowing their shapes. A frontend
    reads them with `@shadestack/client/render`'s site client (`createSiteClient`). Nothing is
    live, so the old unprefixed addresses are gone without aliases.
    - A published page with neither its own social image nor the site's default is given one drawn from its title,
      the site name and the theme (its colours and one of its web fonts), 1200×630 PNG, at the plugin's public route
      `/api/v1/account/website/social-image/…`. Its address ends in a hash of what it shows, so it changes with the
      title, the site name or the theme. It is laid out as an SVG with its text as outlines (satori) and drawn as a
      PNG by the SDK's `svgToPng` ([0009](0009-the-sdk-contract-and-where-plugins-appear.md) point 19), on the server only, kept in the process's memory, never stored;
      a theme without a web font gets none, since no font of the server is used. Previews get none.
11. **Its MCP tools**, safe for the AI, drafting only: `website_list_pages`, `website_get_page`, `website_get_layout`,
    `website_create_draft_page`, `website_add_node`, `website_update_node`, `website_move_node`,
    `website_remove_node_from_draft`, `website_replace_nodes`, `website_check_publish`, `website_set_seo`,
    `website_translate_texts`, `website_list_components`, `website_list_starters`, `website_get_site`,
    `website_get_styles`, `website_set_element_style`, `website_get_animations`, `website_set_animations`,
    `website_get_theme` and `website_save_theme_draft`. They
    change pages node by node or a whole part at once (`website_replace_nodes`: a node, or the whole content, replaced by
    a subtree in one change), place the library's components (their properties, variants and slots), translate texts by
    node, set a page's SEO fields, and set an element's own styles and a page's animations, which go live when a person
    publishes that page (point 6). A node edit given the version from `website_get_page` is refused when the draft
    changed since. A node edit with `dryRun` runs every check a save runs, in a transaction rolled back after them, and
    saves nothing. `website_check_publish` gives what publishing the saved draft would say (the accessibility check's
    errors and warnings, and the search engine warnings of point 7) and publishes nothing. The theme has a draft
    (point 5), so the AI reads it and saves a draft of it that a person publishes (`access.ai` read and update on
    `website-theme`): `website_get_theme` gives the draft and the published tokens with their versions, and
    `website_save_theme_draft` merges a partial change (a section or single tokens) onto the draft, with the
    version it was based on (CONFLICT when the draft moved) and `dryRun`. The merged theme must pass the whole schema
    and the save's checks, and the AI's publish stays refused like any collection's (point 6).
12. **Its admin parts**: the visual editor (full screen, for a page, a component, or a header or footer), the Theme,
    Styles, Components, Header and footer, Redirects and Builds screens under its sidebar group "Site", dashboard
    widgets (pages, the site's builds) and the editor and accessibility panels beside a page. The Theme screen is the
    theme entry's editor (`admin.editorRoute`, the collection hidden from the sidebar's list): it saves a draft,
    publishes it, opens its history and holds the editorial plugin's slot for an entry's actions (schedule, release),
    and a save from a stale version is a CONFLICT with *Reload the theme*.
13. **The visual editor** is the plugin's (editor plan, track C): C1 canvas and transport over the real frontend
    ([0021](0021-editing-over-the-real-frontend.md)), C2 structure, C3 style panel, C4 data and logic, C5 components as
    data, C6 roles and locks enforced by the API ([0022](0022-what-each-editor-role-may-change.md)), C7 interactions,
    C8 versions, reviews and publishing, C9 SHADE's site on the new renderer. The old block editor and its layout
    editor were dropped, not moved.
    - **The component library** (`website_components`, with labels, variants and a default variant; its components'
      own styles in `website_component_styles`). Admins make, change and remove components
      (`website.components.manage`); everyone who reads pages reads them (`website.components.read`). A component is
      built in the same visual editor as a page, on the Components screen. Removing a property, slot or variant, or
      changing a property's type, is refused while a page (its working copy, live version or a version waiting to be
      published) or another component uses it, naming where; removing a component is refused while used. Labels change
      freely; a property's name is its key, kept. The library is what the pages' and the headers' and footers'
      content check takes components from ([0014](0014-pages-are-a-typed-node-tree.md) point 9).
    - **Starter components**, which an admin adds to the library from the Components screen when they choose; once
      added each is an ordinary component, and a name the library already has is left alone. The plugin's own: Section,
      Spacer, Columns, Grid, Text, Hero, Call to action, Features with Feature, FAQ with Question, Download, List,
      Cards, Account, Search and the language switcher, and four account starters (Sign in, Create account, New
      password, My account), each an interactive part using the account action, linking to the others' pages through
      link properties (`/account`, `/sign-up`, `/reset-password` by default). List and Cards loop over one data source,
      chosen when added, and are added once per source (`list-website-posts`). Search is a client island that searches
      the site's index and repeats over its results. Form is the forms plugin's starter, not this plugin's (built 18 November 2026, batch E3a): it is built from a
      published form, chosen when added with the starter's `pick` ([0009](0009-the-sdk-contract-and-where-plugins-appear.md)
      point 21), its fields as elements with their texts in the site's languages, and sends to that form with
      `callRoute` (added once per form, `form-contact`; this plugin's own Form starter and `form: true` are gone). The language switcher repeats over `page.languages`, the page's own language as text
      and the others as links named in their own language.
    - **Starters from other plugins** (`accepts: { starters }`, [0009](0009-the-sdk-contract-and-where-plugins-appear.md)
      point 21): the Components screen lists them beside its own with the plugin they come from, while both plugins are
      on. A given starter is a component as data, its name starting with its plugin's (`appointments-booking`), its
      texts in English and Dutch, each of the site's languages taking its own or the English; it is checked as any
      component when added, never brings raw HTML, and its route calls name routes of plugins that are on.
      A plugin that gives starters builds them with this plugin's SDK (`@shadestack/plugin-website/sdk`, point 20) and
      checks them in its tests with `checkComponent` (`@shadestack/plugin-website/sdk/testing`); appointments and
      commerce do. It takes this plugin as an **optional peer** (and a dev dependency for its tests), never as a
      requirement (Dimitri, 7 November 2026): it bundles the builders it uses, and without the website plugin installed
      its components are simply not registered while its own features (bookings, the shop) still work; a site without
      the website plugin shows the plugin's data, read as JSON, in a component its developer builds.
    - **Raw HTML embeds** are a permission of their own, `website.embeds.manage` (held to by the pages' and parts'
      content check); anyone else saves a page or component with its embeds unchanged.
14. **What core keeps**, for any collection and any plugin:
    - the json field, whose check the plugin keeping the site brings ([0014](0014-pages-are-a-typed-node-tree.md)
      point 8); data sources ([0005](0005-collections-fields-languages-and-media.md));
    - the paths registry: where entries with an address live, for any collection, and where each was last public
      (`public_paths`, per language);
    - preview tokens and preview links (the canvas protocol is the editor's, `@shadestack/tree/canvas`,
      [0021](0021-editing-over-the-real-frontend.md));
    - the Site URL, which emails, CORS and user accounts need ([0017](0017-frontends-and-the-rendering-core.md));
    - user accounts, consent, privacy, retention and media;
    - the site data's own keys (`PublishedSiteData`: the settings, the plugins that are on, consent, outside sources,
      user accounts), in the SDK. **Core keeps no site structure** (Dimitri, 7 November 2026): the navigation and the
      footer (`NavigationContent`, `FooterContent`, `NavigationItem`, and the page links they need) are this plugin's
      (`shared/layout.ts`), given as keys of the site data (`read.site`), and the page shapes are
      `@shadestack/render`'s (point 10).
    - **no editor engine** (7 November 2026, step 7 of moving the engine out of core): core and the plugin SDK import
      none of `@shadestack/tree`, `styles`, `expressions`, `render`, `interactions` or `a11y`, and core's package
      depends on none of them; `pnpm lint` refuses such an import in `shade/` (`NO_ENGINE`, `eslint.config.mjs`).
      What a route answers is plain data of core's own (`AnswerType`), which the plugin reads as its expressions'
      types.
15. **What core gives a plugin for this**, each through the SDK and in its contract
    ([0009](0009-the-sdk-contract-and-where-plugins-appear.md)):
    - **the content API's `read` manifest part**: a plugin's read models under `/api/v1/content/<plugin>/…`, a prefix
      core adds from the plugin's name, served like core's (a read or build token, the same limits, CORS and caching),
      and keys of the site data. A plugin named like one of core's read segments (`site`, `media`, `data`,
      `collections`, `plugin-sites`, `openapi.json`) serves no read models, and core's site keys are never a plugin's.
      Two plugins never meet on a route, since each has its own prefix; site keys are first come, first served.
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
      core compares where entries with an address are with where they were (`public_paths`), remembers it and writes
      **`paths.addresses.moved`**, which a plugin hears in `on`. It reads only what the publish may have moved where
      the sources can say (`AddressSource.moved`: an item's own addresses, in every language); pages stay a full read
      (cheap, and one page's slug can change which page holds a fallback slug), a live template's publish reads every
      item, and a path another entry's row holds sends it to a full read, which decides who keeps it.
    - **preview tokens per plugin** (`createPreviewToken`, `readPreviewToken`): signed with the API's secret, naming the
      plugin that made them. A token is read back only by that plugin, in code SHADE called as it.
    - **core's own previews of collection entries and releases** (C14, built in T1, 16 November 2026): a team member
      makes a link to a frontend's *Preview address* (Settings, Other frontends) for an entry's version or an open
      release; the token, signed with a key of its own, names the target, the frontend, the language and its maker, and
      lives 10 minutes, or 1 hour to 7 days as a **share link**, kept (never its token), listed and revocable. The
      content API's `GET /api/v1/content/preview` shows it in the published shapes, checking every time, as the maker,
      that they may still read it. Making and revoking are audited; the token travels in the query, which no log keeps.
      A plugin's own records get a link at the same address with `previewLinkFor` (experimental). The website plugin's
      pages keep their own preview for now.
    - **a rebuild target** (capability `rebuild`): a plugin's `rebuild` target runs once per burst of rebuild requests,
      after the other frontends' build hooks, as the plugin. What a target asks for itself is dropped, so rebuilds can't
      loop. `requestRebuild` asks for one after a change of the plugin's own and needs `rebuild.request` in the `uses`
      of the plugin's own actor (old 0059 made it grantable to plugins: [0008](0008-one-capabilities-declaration.md)).
    - **the checks of json fields** (`fieldChecks`, 7 November 2026): a plugin decides the value of a json field that
      names one of its checks, at every save and publish ([0005](0005-collections-fields-languages-and-media.md) point
      6a), with the entry's other values, and may describe what changed in it between two versions (`changes`) for
      the version history, reviews and AI changes. The website plugin's trees are json fields it checks with components,
      embeds, roles, interactions and media types of its own ([0014](0014-pages-are-a-typed-node-tree.md) points 8
      and 9); an item template's collection needs one (a top-level json field checked by one of the plugin's own
      checks).
    - smaller manifest parts: `saveChecks` (checks on saving a collection's entries, in the save's transaction, called
      as the plugin's code like `publishChecks`); `publishPrechecks` (a publish check's slow work, before the publish's
      transaction, on the version being published; its result reaches the check as `entry.prechecked`, and core refuses
      with CONFLICT when the entry was saved meanwhile); `mediaUsers`; `adminFrames`; `accepts` (what other plugins may
      give it, [0009](0009-the-sdk-contract-and-where-plugins-appear.md)); the event **`plugins.plugin.switched`** (heard in `on`
      after a plugin is switched, with where the admin sent its item pages while it is off; the hook `onPluginSwitch`
      until batch K2); and a collection's `linkable` and
      `templates` options.
    - **slow work in a worker thread with a budget**: thread tasks (`threadTasks`, `runThreadTask`,
      [0010](0010-services-shade-gives-plugins.md) point 26, 7 November 2026), which the plugin runs its accessibility
      check with (`@shadestack/a11y`, published with SHADE, a dependency of the plugin's, no longer of core's).
    - **the versions waiting to be published** (`versionsAwaitingPublish`).
16. **Core never names the plugin.** The three dependencies on the website's parts went first: the AI's page tools are
    the plugin's through the `mcp` manifest part; delivery gets the layout through the `read` manifest part; redirects
    follow the plugin switch through `plugins.plugin.switched`. The architecture test refuses any part of core named `pages`,
    `layout`, `theme`, `redirects` or `deploys`, and any import of one. `scripts/plugin-names.mjs` knows `website`;
    because it is an everyday word (Open Graph's `og:type`, "the website" in a sentence), it is flagged only as the
    plugin names itself: its namespaces (`website-…`, `website_…`, `website.…`) and its folder (`plugins/website`).
17. **The SDK says what went** ([0009](0009-the-sdk-contract-and-where-plugins-appear.md)). The testing entry's names
    that went with the website (`createRedirect`, `getPublicPage`, `listPublicPages`, `listPublicRedirects`) were
    removed before 0.1.0, with a release note in `plugin-sdk/contract.json`: a plugin's tests read the website's read
    models with `readPluginModel(ctx, '/website/pages')` (`/website/pages/by-slug`, `/website/redirects`) and add a
    redirect through the website plugin's own service or route. Core's page hooks (`onPageSave`, `onPublish`, …) went
    with the pages part (a release note says so): a plugin hears `entries.entry.saved`, `.published`,
    `.unpublished` and `.deleted` in `on` for the pages' collection (the entry hooks until batch K2), an untrusted
    plugin in their ids view.
18. **Tests.** Core's suite runs without the plugin, on the `entry-probe` fixture's collections (a collection with a
    tree, a slug, a singleton and item pages, and an address source). `shade-site`'s browser tests and the plugins'
    site tests install the plugin first (`siteE2eConfig(…, { plugins })`, `pluginSiteE2eConfig(…, { plugins })`),
    whose `e2e/site-seed.ts` makes the site's generic content. The plugin's own tests are in its `test/` folder,
    mirroring its source, and its browser tests in `e2e/`.
19. **Moving tables.** Core's migration `0008_site_tables_to_a_plugin` dropped the pages, navigation, footer and posts
    tables, redirects, theme and deploys; the plugin's `0000_website` creates its own. No instance stored them, so there
    was no copy and no way back besides the backup taken before an update. This is the one-time exception to "releases
    only add" that [0002](0002-an-instance-anywhere-docker-runs.md) records. Once instances are live, moving tables
    between owners needs its own answer.
20. **The plugin's package is a published API** (Dimitri, 7 November 2026): `@shadestack/plugin-website`, with its
    own version line, as the framework adapters have ([0009](0009-the-sdk-contract-and-where-plugins-appear.md)
    point 7): `versioning: 'own'` in its `package.json`, a `## <version>` section per release in its `CHANGELOG.md`
    saying which SHADE versions it supports, and SHADE's plugin SDK as a peer with one range (`^0.1.0`). Besides the
    plugin itself (its entry, `collections` and `tables`), it gives plugin authors the website editor's SDK:
    - `@shadestack/plugin-website/sdk`: the tree and style builders (`@shadestack/tree/build`,
      `@shadestack/styles/build`), the starter helpers (`routeCall`, `stateIs`, `outcomes`, `introHead`,
      `themeButton`…), `NodeTree` and `TreeNode`, and how a page's bindings read fields, data sources' items, the site
      and the visitor (`fieldsExpressionType`, `sourceItemType`, `bindableValues`, `SITE_EXPRESSION_TYPE`,
      `VISITOR_EXPRESSION_TYPE`). In the plugin SDK (its `build` entry and shared field types) until 7 November 2026.
    - `@shadestack/plugin-website/sdk/testing`: `checkComponent`, a starter checked as this plugin checks it when an
      admin adds it, for tests only.
    - (to be built) `@shadestack/plugin-website/server`: a server entry with `addRedirect`, through which the
      WordPress importer makes a 301 redirect for each old permalink that changes, without touching the plugin's
      table. It is built with the importer ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) point
      11.10).
    - (to be built) Publishing it to npm waits for the release job, like SHADE's own packages
      ([0020](0020-releases-licence-and-names.md)); until then the package is private.

    Generic helpers stay in the engine's packages. The theme's default (`DEFAULT_THEME`) is the plugin's own
    (`shared/theme.ts`; `@shadestack/styles` carries no theme).

## Rejected alternatives
- **Website parts in core** (old 0047 points 1–2, and old 0043 point 3's first draft that stopped at the coupling).
  With the coupling gone, keeping them in core would make every instance carry a website it may never have, against
  [0001](0001-what-shade-is.md).
- **The "own website" switch** (old 0042 section 1): a site setting that hid theme, layout, redirects, preview and the
  site's builds on an instance without SHADE's site. What it really switched was preview and builds, and those depend
  on whether a site answers (the Preview address, the build hook), not on a switch. An instance without a site
  simply has no website plugin.
- **Moving the old visual editor into the plugin.** It is replaced by the new editor (editor plan); moving it would be
  work thrown away, and nothing live depended on it.
- **A separate "Globals" concept** for header and footer (old 0008): a second save and publish flow, with its own API
  shape and permissions, duplicating what the collection service does for every entry. Headers and footers are trees
  in a collection, published like a page.
- **Unprefixed read models** (old 0059 point 2 before its "since then" note): read routes and site keys first come,
  first served, so a second plugin keeping a website (a shop's own pages) could clash. A prefix per plugin settles it
  for routes.
- **Core's own analytics, forms or the Astro site in this plugin** (old 0043 point 3's list): the forms plugin has the intake
  and the builder, because systems collect submissions too, so a site without
  this plugin can still show forms ([0010](0010-services-shade-gives-plugins.md)); analytics is its own plugin
  ([0018](0018-privacy-and-the-european-market.md)); SHADE's site is a frontend in its own repository
  ([0017](0017-frontends-and-the-rendering-core.md)).
- **Free CSS on pages** (old 0018's Custom CSS field): styles are typed data, validated and compiled
  ([0015](0015-styles-and-interactions.md)).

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

Core's tests are cited by their path in the `shade` repository, the website plugin's by their path in the workspace
(`plugins/website/…`).

| Threat | Defence | Proven by |
| --- | --- | --- |
| A read model writing, or reading drafts it shouldn't, with an admin's token | Read models run as the plugin's reader: its own actor, reading only, with its `uses` and the site's published content, whoever called; in a read-only transaction, so its own SQL on `ctx.db` doesn't write; core runs `select 1` right after `SET TRANSACTION READ ONLY`, so the read model's first statement can't set it back | `shade/test/features/content-delivery/server/read-api.test.ts`: "runs a read model as the plugin's reader, whoever's token calls it", "runs a read model and a site part in a read-only transaction, so not even its own SQL writes", "keeps the transaction read-only when the read model's first statement asks for read-write" |
| A read model's answer redirecting a site's build, or passing headers of its own | Only an allowed type and a 2xx or 4xx status are sent, with the API's own headers | `apps/api/test/http/controllers/content.plugin-read.test.ts`: "answers JSON and its own allowed answers…", "never sends on a redirect, another status or a type off the allow-list" |
| A plugin taking over core's read routes or site keys, or another plugin's | Each plugin's routes are under its own prefix; a plugin named like a core segment serves none; core's site keys and a second claimant of a site key are refused at validation and at load | `shade/test/features/content-delivery/server/read-api.test.ts`: "refuses core's read routes and site keys, and paths it can't serve", "refuses a second plugin on the same site key" |
| A switched-off plugin still serving the site | Read models, site parts and address sources count only while their plugin is on | `shade/test/features/content-delivery/server/read-api.test.ts`: "needs content.read, and serves nothing while the plugin is off"; `shade/test/features/paths/server/moves.test.ts`: "counts a plugin's sources only while the plugin is on" |
| One plugin reading another's preview links through the SDK | A preview token names the plugin that made it and is read back only by it, in code SHADE called as it | `shade/test/features/preview/server/preview.test.ts`: "gives a token back only to the plugin that issued it, and only to code SHADE called as that plugin" |
| A public route rebuilding the site on every call | `requestRebuild` needs `rebuild.request` in `uses` for the plugin's own actor; a read token asks for nothing; bursts are gathered (also for a request on `ctx.rebuild` itself, past the SDK) | `shade/test/features/content-delivery/server/rebuild.test.ts`: "needs rebuild.request in the uses of the plugin’s own actor, and refuses a read token and no actor"; `shade/test/features/content-delivery/server/frontends.test.ts`: "calls the frontends’ webhooks, then each plugin’s rebuild target that is on, once per burst (decision 0013)" |
| A rebuild target making the site rebuild forever | What a rebuild target asks for itself (`requestRebuild`, `ctx.rebuild.request`) is dropped | `shade/test/features/content-delivery/server/frontends.test.ts`: "never takes a rebuild asked for from inside a rebuild target, so a target can't make rebuilds loop" |
| The build hook reaching into the server's network | Only public addresses, or the site runner's `/rebuild`; a refused one is logged as a failed build | `plugins/website/test/server/builds.test.ts`: "calls an internal address only for the site runner's /rebuild" |
| A forged build report | Only the site's build token reports (`build.report`); a read token or a session is refused | `plugins/website/test/server/builds.test.ts`: "records the build report on the builds sent before the build started"; `plugins/website/e2e/website.spec.ts`: "takes build reports from the site's build token only" |
| A page published with an accessibility error, or past the check | The publish check runs on every publish route, as the plugin's code, in a worker with a budget; errors, a timeout, a failed worker or an `internal` stop refuse with VALIDATION and go to the error log | `plugins/website/test/server/accessibility.test.ts`: "refuses a page with an accessibility error, with its issues", "refuses a run past its budget, or one that failed, and writes it to the error log", "refuses with VALIDATION and writes the error log when core's own route publishes, not only the plugin's code"; `shade/test/features/entries/server/save-checks.test.ts`: "runs a publish check as its plugin's code too, with the caller's actor, from core's context"; `apps/api/test/threads/task-threads.test.ts`: "stops a thread past its budget, and says so", "says a run failed when the task failed, the thread threw, ended without an answer, ran out of memory, or the input can't cross" |
| A header or footer slipping an accessibility error onto every page | It is checked alone when published, and with every page that shows it | `plugins/website/test/server/parts.test.ts`: "are checked for accessibility when published, alone and on the pages that show them" |
| Slow checks holding up every publish, or the server | The check runs before the styles compile (the styles' row is locked only for its upsert); at most two workers at once, each with memory limits | `plugins/website/test/server/accessibility.test.ts`: "holds nothing other publishes need while a page's check runs…"; `apps/api/test/threads/task-threads.test.ts`: "runs at most maxThreads at once; …", "gives the thread its plugin, task, input and heap limit, …" |
| A check waiting for a worker holding a pooled connection and the page's row lock (or a release's) for up to 30 seconds, so publishes queue and run out of connections | The worker run is a publish precheck, before the publish's transaction (and a release's), on the version being published; in the transaction only the version (core: CONFLICT when saved meanwhile) and the check's input (the plugin: CONFLICT when components, the styles it reads or languages changed) are compared; the scheduled-publish schedule publishes each due one on the API's pool | `shade/test/features/entries/server/publish-checks.test.ts`: "runs before the publish's transaction, on the version being published, …", "lets the entry save while its precheck runs, then refuses with CONFLICT; …", "prechecks each item of a release before the release's transaction, …", "runs a due schedule's precheck after the schedules before it committed, never inside the schedules job's transaction"; `plugins/website/test/server/accessibility.test.ts`: "checks a page before its publish locks anything: …", "uses a precheck's result only for what it checked, …" |
| A release (or any publish) refused for ever because another page's local styles changed while its check ran | The check's input, and so what is compared, holds only the styles the page reads: the sheet's global parts and the local styles of its own tree and its components' | `plugins/website/test/server/accessibility.test.ts`: "compares only the styles a page reads: …"; `plugins/website/e2e/website.spec.ts`: "publishes a release of two pages when the first one dropped a styled node" |
| A page whose component changed under it | A change that removes what pages use, and removing a used component, are refused, naming where; publishing checks the page against the library as it is now | `plugins/website/test/server/components.test.ts`: "refuses a change that removes what pages use, naming them; and its removal while it is used", "takes instances on pages, checked against it, and gives a page the components it uses with their own styles" |
| Styles that inject CSS | Saving validates against the allow-list; publishing compiles and refuses a stored sheet that doesn't (written past the gate) | `plugins/website/test/server/styles.test.ts`: "stores what validation gives back…", "compiles the styles when a page is published, and refuses styles that don't compile" |
| A node's local styles reattached to a new node with its id | Saving a page removes its gone nodes' local styles in the save's transaction; saving the sheet stores none of nodes that are gone; deleting a page removes its own | `plugins/website/test/server/styles.test.ts`: "removes a node's local styles when a saved page no longer has it…", "stores no local styles of nodes a page doesn't have…", "removes a page's local styles with the page" |
| A draft (an AI's included) taking styling off the live site | A node is gone only when neither the working copy nor the published version has it; publishing removes what it dropped | `plugins/website/test/server/styles.test.ts`: "keeps the local styles of a node the live page still has when a draft removes it, until it is gone from both" |
| A later draft taking styling off a version waiting to go live (in a release, a scheduled publish or a review) | A waiting version counts as shown too (`versionsAwaitingPublish`), on saving a page, saving the sheet and publishing; each reads it again with the entry's row locked (`FOR SHARE` against the save's `FOR UPDATE`) and refuses with CONFLICT when a save came in between | `plugins/website/test/server/styles.test.ts`: "keeps the local styles of a node a version waiting to be published has (a review, a release, a schedule), until nothing holds it"; `shade/test/features/content-delivery/server/waiting.test.ts`: "names the versions an open release, a pending schedule and a pending review hold, and none once they are done", "leaves out unpublishing: …", "never keeps a version a save is replacing: …" |
| A save check's write surviving a refused save | Save checks run in the save's transaction | `shade/test/features/entries/server/save-checks.test.ts`: "undoes what a check wrote when the save is refused" |
| A page hiding the preview, search or the islands' path | Slugs and item addresses may not start with the site's own segments (`RESERVED_SLUGS`) | `plugins/website/test/server/read.test.ts`: "keeps page and item addresses apart from the languages, the site and each other"; `plugins/website/e2e/website.spec.ts`: "edits pages as entries of its collection, with the site's own paths kept free" |
| The admin framing another origin | `frame-src` holds only http(s) origins the plugins that are on name, asked as each plugin | `shade/test/features/plugin-manager/server/admin-parts.test.ts`: "takes the origins that the plugins that are on name, asked as each plugin, and only http(s) origins" |
| The AI publishing or deleting through a plugin's tools, or editing the layout | MCP never reaches a collection's publish or delete, a plugin's included; the page tools draft only; the layout is read only | `shade/test/features/ai/server/mcp/tools.test.ts`: "never lets MCP publish or delete entries of any collection, a plugin's too"; `plugins/website/test/server/mcp.test.ts`: "creates an unpublished page, from elements and text only", "never publishes, and reaches neither the layout's writes nor another role's actions" |
| A data token reaching pages | Data tokens refuse collections whose entries have an address (`linkable`) | `apps/api/test/routes/data.test.ts`: "needs collections for a data token, and only for a data token" |
| Redirect chains and loops | Every redirect points at a final target; a loop is refused | `plugins/website/test/server/redirects.test.ts`: "never makes chains or loops" |
| Core growing a website part again, or naming the plugin | The architecture test and the plugin names rule | `test/scripts/architecture/architecture.test.ts`: "has none of the website’s parts and imports none"; `test/scripts/plugin-names.test.ts` |
| The editor's saves carrying what the collection's owner didn't give, a binding reading what the page can't, or a role lifting a lock in the browser only | The plugin's content check (`website:tree`), which core runs at every save and publish, takes components, embeds and interactions only from the plugin's own library, permission and interactions, and checks bindings against its own `treeTypes` ([0014](0014-pages-are-a-typed-node-tree.md)); the publish check again; locks and roles enforced against the stored version | `plugins/website/test/server/trees.test.ts`: "refuses scripts, components the library doesn't have, and bindings to what isn't there", "holds builders and content editors to their role and the locks, against what is stored, on headers and footers too"; `plugins/website/test/server/bindings.test.ts`: "types what a tree's bindings read: the entry's own fields, the site and each source's items"; `plugins/website/test/server/data.test.ts`: "saves and publishes a page bound to its fields and the posts, and gives the site its own values" |

Not covered here: a due schedule publishes in its own transaction and is marked done after it: a process that stops
between the two publishes the same version again a minute later, which changes nothing. Redirects that fail to follow
a plugin switched off: the website plugin hears `plugins.plugin.switched` after the switch's transaction, so when its
redirects can't be written the plugin is off without them until a retry writes them; a delivery that keeps failing is
listed among the failed deliveries ([0051](0051-one-event-bus.md)).

## Consequences
- An instance without the plugin has no pages, layout, theme, posts or redirects. Its content API answers the site data
  without them (no `theme`: the frontend styles itself), and `/api/v1/content/website/pages` is 404.
- Plugins whose pages are the website's (commerce's item pages, appointments' booking starter on a page) install it in
  their tests; their own code names no collection of it.
- Data tokens never reach entries with an address of their own (`linkable`), as they never reached pages.
- `GET /api/v1/content/site` takes a plugin's keys as it gives them, checking the shapes SHADE's renderers read. The
  stricter check the old globals service ran before publishing is gone; the plugin's navigation and footer content
  must keep matching what its layout sources give.
- The site runner reports builds (`build.report`) to `/api/plugins/website/builds/report`.
- An instance with SHADE's site sets two addresses in the plugin (the Preview address, the build hook) beside the
  Site URL in core; one without a site sets none and loses nothing.
- Scheduled publishing, custom roles, reviews and releases ([0006](0006-accounts-roles-and-permissions.md),
  [0012](0012-drafts-schedules-reviews-and-releases.md)) work on the plugin's collections as on any other.

## Revisit when
- An instance is live: moving tables between owners, or converting stored data, needs a migration path of its own.
- A second plugin keeps a website (a shop's own pages): read routes are already per plugin, but site keys are first
  come, first served; a namespace for site keys would be the answer.
- A site needs layout content that varies per page section (several menus): more headers and footers, or components,
  not more singletons.

## History
- 20 October 2026: written, consolidating the old records named above; the move into a plugin built.
- 21 October 2026: accepted; names revised (the content API, manifest parts, rebuild and build, team members, user
  accounts) and forms left to a forms plugin.
- 24 October 2026: the plugin's deploys became its builds (naming pull request 9); the accessibility check's thread
  entry became `dist/accessibility-thread.mjs` (naming pull request 11).
- 28 October 2026: pages are trees of HTML elements, not blocks (editor plan C3; a migration emptied the pages' blocks,
  no site being live), and the Custom CSS field went; item templates bind to their item (after C4); the component
  library (C5a); starter components and embeds (C5b); Search, Form and the language switcher as starters (C5c).
- 29 October 2026: blocks removed (C9), the theme screen previews on the canvas, the plugins' own blocks wait to come
  back as starters; the AI's tools reach components, styles and animations (C8); starter components from other
  plugins.
- 30 October 2026: headers and footers are trees in `website-parts`, with the menu and footer kept as content.
- 31 October 2026: the account starters; `account` is no longer a reserved slug.
- 31 October 2026: the plugin SDK testing entry's deprecated website names removed before 0.1.0 (point 17).
- 7 November 2026: core keeps the json field and its plugins' checks (`fieldChecks`, point 14), the first step of
  moving the website editor's engine out of core.
- 7 November 2026 (step 2 of that move): the pages' and parts' content is a json field the plugin checks itself
  (`website:tree`, points 12 to 15); core's tree field and the manifest parts `treeComponents`, `treeEmbeds`,
  `treeRoles` and `treeInteractions` are gone.
- 7 November 2026 (step 3 of that move): the accessibility check runs in the plugin, as its thread task
  `accessibility` ([0010](0010-services-shade-gives-plugins.md) point 26, point 15), in the API's thread entry for
  thread tasks (`dist/task-thread.mjs`); core's `checkAccessibilityOnServer` and `dist/accessibility-thread.mjs` are
  gone, and core no longer depends on `@shadestack/a11y`. The check no longer runs `validateTree` again at publish:
  the content's own check (`website:tree`) just did.
- 7 November 2026 (step 5 of that move): the theme is the plugin's alone (point 5: its schema and default in the
  plugin, its CSS in `@shadestack/styles`), and the page shapes are `@shadestack/render`'s (point 10); core's read
  client knows no plugin (its `read<T>(path)` reads any plugin's read model), and `@shadestack/client/render`'s
  `createSiteClient` reads the website's.
- 7 November 2026 (step 6 of that move): a page's changes between versions are the plugin's to describe (its field
  check's `changes`, node by node); core's version history, reviews and AI changes show them without reading the tree.
- 7 November 2026 (step 7 of that move): the plugin's package is `@shadestack/plugin-website`, versioned on its own,
  with the editor's SDK for other plugins (point 20: the builders, starter helpers, binding types and `checkComponent`,
  out of the plugin SDK); plugins that give starters take it as an optional peer (point 13); the navigation, the footer
  and the theme's default are the plugin's, and core keeps no site structure and depends on no engine package (point
  14).
- 11 November 2026: importing from WordPress accepted, to be built: the package gains a server entry for its redirects
  (point 20; [0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) point 11).
- 13 November 2026: statuses and paths checked against the code.
- 16 November 2026: core previews of collection entries and releases, with share links (point 14; C14, built in T1).
- 17 November 2026: the hooks `onPluginSwitch` and the entry hooks, aliases of their events until 0.1.0, removed: the
  website plugin hears `paths.addresses.moved` and `plugins.plugin.switched` in `on` (points 15 and 17), batch K2 (mess review
  rank 2).
- 17 November 2026: after a publish core follows only the addresses it may have moved (`AddressSource.moved`; point 15;
  read and publish speed RP3).
- 18 November 2026: the Form starter is the forms plugin's, with a pick of the form; this plugin's own Form starter and `form: true` are gone, and core keeps no forms intake (points 8 and 14; batch E3a).
- 19 November 2026: a page's or part's own styles and animations go live only with its own publish, marked in its versions (`design`), and the MCP tools gain `website_get_site` and `website_list_starters` (points 6 and 11; batch WS-AI).
- 26 November 2026: the MCP tools gain `website_replace_nodes`, `website_check_publish` and `website_set_seo`, and a dry run
  for node edits (point 11).
- 26 November 2026: a search engine lint beside the accessibility check, warnings only and never stored (points 7 and
  11).
- 26 November 2026: a generated social image for a published page without one (point 10).
- 26 November 2026: the theme is the `website-theme` entry, with drafts, history and a publish; `website.theme.read`
  and `.update` gave way to the collection's own actions, and its readers read the published version (points 2, 5, 10,
  11 and 12).
- 26 November 2026: the MCP tools gain `website_get_theme` and `website_save_theme_draft`, built (point 11).
