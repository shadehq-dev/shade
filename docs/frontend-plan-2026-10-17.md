# Frontend plan (October 2026)

*Decision numbers in this document were changed on 20 October 2026 to the records that now hold those decisions;
the table under "Earlier records" in [the decisions index](decisions/index.md) maps each old number to its new record.*

The plan for checking and updating every frontend: the admin (and the plugins' screens), SHADE's own site and
`@shadecms/astro`, `@shadecms/client` and the framework packages, and their dependency versions. Approved by Dimitri
on 17 October 2026; each step is one pull request, ticked off here and in the roadmap as it lands.

## Context
Today's architecture work changed structure, not screens. Dimitri asked for a check of every frontend, and for fixes plus dependency updates, all done to a plan. The frontends are:
- the admin (core and the three plugins' screens);
- SHADE's own site and `@shadecms/astro`;
- `@shadecms/client` and the Next, Nuxt and SvelteKit packages.

Three read-only audits found:
- **Admin:**
  - There is no shared list, empty, pager or error component: 12 list screens each build their own.
  - A failed request on any screen looks like "nothing here yet" (0 screens read the fetch's `error`).
  - Empty states show twice (Pages, Collections), and pagers show with no data (4 screens).
  - The sidebar runs off the screen.
  - Navbars overflow on phones, and the page editor has no phone fallback.
  - 10 dates ignore the admin language, raw codes are shown untranslated, and 10 search inputs are labelled only by their placeholder.
  - Rows can only be opened with a mouse.
  - Modal footers and success toasts are inconsistent.
- **Site and packages:**
  - `html.ts` lacks 6 of 17 blocks.
  - Astro and `html.ts` differ in about 15 places: classes, wrappers, variants and images.
  - The styles have drifted (breakpoints, padding, spacer sizes), and blocks depend on the site's `.container`.
  - Focus styles are inconsistent; the consent banner takes focus on load; the header menus don't close on Escape.
  - Forms and search stop working after a preview update.
  - Some cart, booking and product-grid markup is inaccessible.
- **Dependencies:**
  - Patches and minors are behind: Nuxt 4.6.2, Nuxt UI 4.12, Vue 3.5.44, Astro 7.4, ESLint, Vitest, Playwright, zod, Iconify.
  - `@axe-core/playwright` is pinned 4 minors behind.
  - Majors are waiting: TypeScript 7, VueUse 15, `@nuxt/fonts` 1.0, pnpm 12.
  - The SvelteKit package declares no peer dependencies.

The goal: every screen and block correct, consistent, accessible and responsive, on current dependency versions. Each step is checked the same way as before.

## How the work runs (applies to every step)
- **PRs:** one PR per step, in the repo it touches. A docs PR goes with any user-visible or developer-facing change (CLAUDE.md rule). PRs are merged with `--delete-branch` when green.
- **Core checks:** `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm test:e2e`, the architecture test.
- **Workspace checks** (whenever the site, plugins, packages or admin host change): typecheck, tests, and the site's `pnpm test:e2e`.
- **Screenshots:**
  - A temporary spec (as used today) logs in with the e2e test admin, seeds realistic content and photographs every screen at 1440 and 390 wide, plus the site's pages.
  - It runs before step 1 as the baseline and after each admin or site step.
  - The spec is never committed. Its screenshots are shown to Dimitri at each phase.

---

## Phase 0: Baseline (no code changes)
0. **Seeded screenshots of everything:** every admin route, plus what today's run missed:
   - the page editor with blocks;
   - media with images and documents;
   - a page's history;
   - a release and a review;
   - the plugin screens with data;
   - the site's pages, including a background Hero, a Section with an image, the language switcher and the cart.

   Anything the audits missed goes into the matching step below.

   **Done (69 screenshots, site test CMS).** It confirmed:
   - the sidebar hides the whole Admin group at 1280×720;
   - on phones, the page editor shows only the outline, with no way to the preview or the inspector;
   - the entry editor's navbar is cut off on phones.

   New findings, added to steps 7 and 10–11:
   - **Page editor:** the outline panel's title is cut off by the language select ("Outlin").
   - **Cards and list blocks:** they show the literal text "placeholder" where an item has no image (step 11).
   - **Rich text:** a block outside a Section ("Ons verhaal") sits off-centre in a narrow column, and the two columns of a Columns block are styled differently (step 10).

## Phase 1: Dependencies
1. **Patches and minors in every repo** (shade, then the site and plugins through the workspace lockfile):
   - nuxt and @nuxt/kit 4.6.2, @nuxt/ui 4.12.0, vue 3.5.44, vue-tsc 3.3.13;
   - astro 7.4.0, @astrojs/node 11.1.8;
   - eslint 10.13, eslint-plugin-better-tailwindcss 4.9.1;
   - vitest 5.0.5, @playwright/test 1.64.1, zod 4.6.7;
   - @iconify-json/lucide 1.2.145 everywhere: the exact pin in `packages/astro` becomes `^`, like the others;
   - `@axe-core/playwright` to ^4.14.0, moved to `devDependencies`;
   - `@types/node` ranges aligned at ^22.20.4.

   Node stays 22 (Docker, CI and engines unchanged).

   **Done.** Two things came with it:
   - **Nuxt UI 4.12** adds a chart component that needs an optional package SHADE doesn't install. The plugin host,
     which imports every component, now leaves out components whose optional package is missing
     (`apps/admin/modules/shade-plugins.ts`).
   - **axe 4.14** checks more, and found five real problems, now fixed:
     - the sidebar's deploy status was named "Recent deploys" while it showed "Not deployed yet";
     - the audit filters and the time zone select had names that didn't include what they showed (they now have
       visible labels);
     - select placeholders were below 4.5:1 contrast;
     - the visitors screen's link was told apart by colour only.
   - **vue-tsc stays at 3.3.11, pinned exactly.** 3.3.13 reports `.value` errors on plain values in the plugins' admin
     templates (the workspace's typecheck with every plugin loaded); 3.3.11 does not. Try again with the next release.
2. **SvelteKit package:** `peerDependencies` for `svelte >=5` and `@sveltejs/kit >=2`, plus a `./preview` subpath like Next and Nuxt have. Optionally, `@sveltejs/kit` as a devDependency so its types are checked; that adds a dependency, so ask Dimitri first. Upper bounds on the other peer ranges (`next <17`, `nuxt <5`, `react <20`, `vue <4`).

   **Done, smaller than planned.** `@shadecms/sveltekit` uses only Svelte (no `@sveltejs/kit` import, and
   `ShadePreview` comes from its main entry), so its peer is `svelte >=5 <6`; no new dependency, no `./preview` entry.
   Upper bounds: `next >=15 <17`, `react`/`react-dom >=19 <20`, `nuxt >=4 <5`, `vue >=3.5 <4`.
3. **Majors, one PR each, kept only when every check passes:**
   - **`@vueuse/core` and `@vueuse/nuxt` 15:** apply the migration notes.
   - **`@nuxt/fonts` 1.0.**
   - **TypeScript 7:** only if vue-tsc, `astro check` and typescript-eslint support it. Otherwise it's recorded in the roadmap as waiting, with the reason.
   - **pnpm 12** (`packageManager`, CI): last and optional, since it rewrites the lockfiles.

   Each one needs a green run of every check across the workspace. Anything that fails is reverted and noted.

   **Done:**
   - **VueUse 15:** updated, with no code changes (shadecms/shade#264).
   - **`@nuxt/fonts` 1.0 waits for Nuxt UI:** Nuxt UI 4.12 depends on `@nuxt/fonts` ^0.14 and installs that module
     itself, so the admin moving to 1.0 would only add a second copy.
   - **TypeScript 7 waits for its tools:** typescript-eslint accepts `<6.1.0` and `@astrojs/check` `^5 || ^6`
     (vue-tsc already accepts it).
   - **pnpm 12 waits:** its install refuses the build-script settings (`onlyBuiltDependencies`) and asks for approvals
     in a new form. Moving means migrating that config in both workspaces, the Dockerfiles and CI at once, which is
     tooling work of its own rather than a frontend update.

## Phase 2: Admin
Shared pieces first, so the screens then use them instead of each building their own. New shared components go in `apps/admin/app/components/list/`, next to `ConfirmModal` and `useConfirm`.

4. **Shared list pieces:**
   - **`ListPager`:** hidden when `total <= perPage`, right-aligned. One `perPage` per kind of list (20 for content, 50 for logs).
   - **`ListEmpty`:** shown through `UTable`'s `#empty` slot, so a table shows only one empty state.
   - **`ListError`:** reads `useFetch`'s `error` and offers a retry.
   - **Applied to all 12 list screens**, including Media's list view (no empty bordered box) and Releases, Reviews and Roles (currently a bare `<p>`).
   - **Payments and Email without `private.read`:** they show "you can't see this" instead of "no payments".
   - **Slideover loading:** a spinner with text, shared, replacing the textless `UEmpty` loader in `ai-changes.vue` and `reviews.vue`.

   **Done.**
   - **The pieces:** `ListEmpty`, `ListPager`, `ListError` (with `role="alert"`) and `ListLoading` in
     `apps/admin/app/components/list/`.
   - **Where:** all 16 list screens, plus the plugins screen's empty catalogue.
   - **Page sizes:** 20 rows for content (forms and visitors were 25) and 50 for logs and rules (the email log was 20).
   - **Tested:** `e2e/tests/lists.spec.ts` checks the single empty state without a pager, and a failed request with
     a working retry.
5. **Forms, modals and permissions:**
   - **Modal footers:** every modal gets Cancel plus a primary action in `#footer`: redirects, tokens, visitors, UserForm, UserPassword, EditorCreatePage, PluginSettings.
   - **Releases create** becomes a form, so Enter submits.
   - **Success toasts after delete:** redirects, tokens, roles, analytics sites.
   - **`useUnsavedGuard`** (`apps/admin/app/composables/useUnsavedGuard.ts`) on settings, theme, email, payments, the plugin settings page and slideover, and commerce stock.
   - **The Settings navbar Save** also saves or clearly separates the Frontends and Retention cards.
   - **"New user" and "New role" buttons:** gated by `can()`.
   - **Admin routes:** `definePageMeta({ can })` on every admin screen, not just theme, tokens and users, so the route refuses what the sidebar hides.
   - **`danger` confirmations:** used for unpublish and theme reset too; the redirect delete gets a description.

   **Done, with three differences from the plan:**
   - **Modal buttons stay at the end of the form**, where most modals already had Cancel and the primary action.
     The three without Cancel (redirects, the token form, renaming a visitor) got one. The release form is a
     `<form>`, so Enter creates the release.
   - **"New role" needs no gate:** the Roles screen as a whole needs `users.manage`. "New user" and the users' row
     actions now need `users.manage` on a screen that `users.read` opens.
   - **The plugin settings slideover gets no leave guard:** it is a panel, not a route. Commerce stock follows in
     step 9.

   Also done:
   - 18 screens refuse, by route, what the sidebar hides.
   - Unsaved guards on settings, theme, email, payments and uploaded plugins' pages.
   - The Settings form is set apart from its cards that save on their own.
   - Success messages after removing a redirect, revoking a token and deleting a role.
   - The redirect placeholders translated.
   - `e2e/tests/unsaved.spec.ts` covers the guard.
6. **Sidebar** (`apps/admin/app/layouts/default.vue`):
   - The Admin group becomes collapsible, like Content.
   - Collection groups remember whether they're open (per browser) instead of all starting open.
   - The sidebar body scrolls inside the viewport (checked in a screenshot at 1440×900 and 1280×720).
   - Plugin entries go in their own "Plugins" group instead of always under Content.

   **Done.** One change from the plan: content groups start open and only Admin starts closed. Editors use Layout and
   Content every day; closing those too made everyday screens a click further away.
   - **Groups remembered:** which groups are open is remembered per browser once someone changes it. The current
     screen's group opens without that being remembered.
   - **Extensions:** plugins' screens are under "Extensions", since "Plugins" is already the admin screen's name.
   - **Search** lists screens inside groups too.
   - **Tests:** `e2e/tests/sidebar.spec.ts` checks it at 1280×720. Two tests now open the Admin group or match a link
     name exactly.
7. **Responsive:**
   - **Navbar actions:** the entry editor's 7 navbar controls and the analytics selects fold into a menu below `md`.
   - **Fixed filter widths become `w-full sm:w-…`:** audit, entries range filters, forms, redirects, payments, media list columns, and commerce.
   - **VisualToolbar:** shows history and preview from `xl`, not `2xl`.
   - **The page editor below `lg`:** a notice with a link to the text view (`EditorTextView.vue`), instead of three squeezed panels.
   - **The theme screen below `lg`:** says the preview needs a wider screen.

   **Done:**
   - **Entry editor:** the language select and status get a row of their own below `md`, and Save and Publish show
     only their icons on phones, keeping their names for screen readers.
   - **Filters:** toolbars wrap instead of scrolling filters out of sight (one setting in the admin's `app.config.ts`).
     Filters in the body take the full width on phones, and the media list hides its size columns.
   - **Page editor and theme:** a notice below `lg`. The outline's title no longer gives way to the language select.

   **Not changed, on purpose:** the visual editor's toolbar already moves history and preview into a menu below `2xl`,
   because 1280px is too narrow for them; the audit misread that as missing. At 1280×720 the sidebar's Admin group
   is reached by scrolling, with the footer always in view.
8. **Texts and accessibility:**
   - **Dates:** one locale-aware date helper used everywhere, replacing the 10 `toLocaleString()` calls. Core screens and the plugins get it through the admin host.
   - **Error page:** `error.vue` passes the locale.
   - **Translated codes:** token scope, role and collection labels, and audit action names, translated through existing keys or new ones in both languages.
   - **Hardcoded text into `t()`:** the redirect placeholders, `'PDF'`, and `Re:`.
   - **Search inputs:** `aria-label`s on all 10.
   - **User menu:** an accessible name when the sidebar is collapsed.
   - **Rows by keyboard:** entry rows get a real link in the title, and commerce order rows a link or button.
   - **Row actions name their row:** roles, plugin backups, audit details, and pages and users "More".
   - **The locales test** keeps both languages in step.

   **Done:**
   - `formatDate` (`apps/admin/app/utils/dates.ts`) is in the plugin host along with `refDebounced`, ahead of step 9.
   - The error page uses the admin's language.
   - The token screen shows scope, role and collection names instead of codes.
   - Search inputs, the passkey name and the collapsed user menu have accessible names.
   - Entry titles are links.
   - Row actions name their row.
   - A document's kind comes from its type (fonts said "PDF").

   **Left as they are:**
   - **The audit log's action codes stay:** the screen notes that summaries are recorded in English, and the codes
     are its filter values.
   - **The `Re:` reply prefix stays:** it is the same in both languages.

   Three tests now look up a link or label exactly, since the new names also contain the text they searched for.
9. **Plugin admin screens** (each plugin repo, plus core's admin host):
   - **Analytics:**
     - loading and error states;
     - its table in an overflow wrapper with working truncation;
     - try/catch and a toast when removing a site;
     - a Cancel button on the add-site form.
   - **Commerce:** a page title (`useSeoMeta`), debounced search, keyboard-reachable rows, a right-aligned pager, a locale date.
   - **Appointments:** a locale date, and the time zone taken from settings instead of a hardcoded `'Europe/Amsterdam'`.
   - **Admin host:** add `refDebounced` to `ADMIN_HOST_IMPORTS` (`shade/shade/features/plugin-manager/shared/admin-host.ts`), and document it in the plugins guide.
   - **Uploaded plugin pages:** an error state instead of a blank page.

   **Done.** Found along the way: the admin's names (`formatDate`, `apiErrorMessage`, …) reach an installed package's
   script but not its template. A template calls them through a binding of the script; the plugin guide now says so.
   The appointments time zone already came from settings: `'Europe/Amsterdam'` is only the fallback before they
   load.

## Phase 3: Site, Astro and the framework packages
10. **One set of block markup and styles:**
    - **Astro sets the markup:** `html.ts` (`packages/client/src/html.ts`) is brought in line with the Astro components: wrappers, class names, `data-*` attributes (`data-count`, `data-variant`, `data-stack`, `data-reverse`), Hero/CTA secondary buttons, Features icons, the FAQ `<dl>`, Download, the Spacer variant, Grid cards.
    - **One stylesheet:** the Astro components' scoped styles move into `packages/client/src/blocks.css`, which both use (`@shadecms/astro` imports it). That gives one set of breakpoints, paddings, gaps and spacer sizes.
    - **No more `.container` from the site:** blocks get their own `.shade-container`, fixing Account, Cards, Download, LanguageSwitcher, List, Header, Footer and commerce.
    - **Container-width Section** gets a working `max-width` (it currently targets `display: contents` children).
    - **Focus styles:** one block focus style, using theme variables.
    - **A parity test:** each block, with sample props and every variant, is rendered by Astro's container API (`astro/container`) and by `html.ts`; the test compares normalised markup, so drift fails the build.

    **Done**, together with step 11's images (the parity test needs both):
    - **The stylesheet:** the 22 style blocks are in `blocks.css`, which `BlockRenderer.astro` imports. Every selector
      starts with `.shade-`, so nothing leaks once they are no longer scoped.
    - **`html.ts`:** writes the same markup, `<picture>` images included. A site supplies icons through `iconsFrom`
      rather than `@shadecms/client` depending on an icon set.
    - **Section backgrounds:** `layoutElement` gives a section's background and inner element, and the Next, Nuxt and
      SvelteKit packages render them.
    - **The parity test:** `packages/astro/src/blocks/parity.test.ts` (20 tests, every variant) runs in its own Vitest
      project, with a stand-in adapter for the server islands. It catches a changed class.
    - **The site:** looks the same as before (screenshots), and its 45 browser tests pass.
11. **Missing renderers and images in `html.ts`:**
    - **Three missing blocks:** `list`, `cards` (data items through `HtmlContext.data`) and `language-switcher` (`HtmlContext.alternates`).
    - **`form`, `search` and `account`** need scripts or a visitor session. They render a documented placeholder, and the frameworks guide says to supply a component.
    - **`imageHtml`:** becomes `<picture>` with AVIF and WebP sources, the focal point, `fetchpriority` and `sizes`, as `Image.astro` has.
    - **Section backgrounds:** an image element plus a scrim instead of an inline `background-image`, which also suits a strict CSP.

    **Done.**
    - **What it renders:** `blockHtml` renders Cards and the Language switcher. `layoutElement` renders List and its
      `#item`s, which `prepareBlocks({ data })` makes from the source's items.
    - **The context:** `htmlContext()` builds a context with the data items' media and links. The framework packages
      take `data`, `alternates` and `icon`.
    - **Tests:** the parity test covers all three (23 tests).
    - **Form, search and account** return null, as documented: a site gives its own component.
    - **Two Phase 0 findings were not bugs:**
      - the cards' "placeholder" text is the test content's own (a List whose text block says "placeholder");
      - "Ons verhaal" sits in the Text block's normal reading width (a centred 48rem column).
12. **Site accessibility and behaviour** (`packages/astro/src/site`, `shade-site`):
    - **Header:** dropdowns and the phone menu close on Escape and outside clicks, with focus managed; consistent `aria-current`; a focus style.
    - **Footer:** new-tab links say so.
    - **Consent banner:**
      - it no longer takes focus on load;
      - it gets a labelled region;
      - it uses `--color-primary-contrast` and a theme shadow, and logical `inset-inline-start`.
    - **Headings:**
      - a page without a Hero gets a visually hidden h1 with its title;
      - Heroes after the first render h2;
      - the commerce Cart heading becomes h2.
    - **LanguageSwitcher:** a named `<nav>`.
    - **Head tags:** `og:locale` and `theme-color` (the theme's primary).
    - **Preview:**
      - after a fragment update, forms and search re-initialise (an event that `Form.astro` and `Search.astro` listen for);
      - check whether `/preview` binds item templates the way `fragment.astro` assumes, and fix the route that doesn't.

    **Done:**
    - **Header:** Escape and outside clicks close the phone menu and the dropdowns, with the focus returned; one
      dropdown open at a time; a focus style; `aria-current="page"` for the current language too.
    - **Footer:** social links say they open a new tab, through `.shade-visually-hidden`.
    - **Consent banner:**
      - no focus on load;
      - the primary button uses `--color-primary-contrast`;
      - a theme shadow;
      - `inset-inline-start`.
    - **Headings:** one h1 per page, through `headingBlockId` in both renderers (`mainHeadingBlock`), and a hidden h1
      for pages without a Hero.
    - **Language switcher:** named "Taal" or "Language" when it has no label.
    - **Head tags:** `og:locale` and `theme-color`.
    - **Preview:** forms and search set up again on `shade:content`.
    - **`/preview` already bound item templates** (the API's `getPreviewPage` binds the sample item), so the two
      routes agree. The Cart heading follows in step 14.
13. **Framework packages:**
    - **Next:** `ShadePreview` resets its state when `page` changes.
    - **Nuxt:** stable vnode keys.
    - **`ShadePreview` in all three:** passes `onLayout`.
    - **Guide:** the frameworks guide documents including `blocks.css` and the theme CSS in Next and SvelteKit.

    **Done.** The previews also pass on `data`, `alternates` and `icon` (from step 11).
14. **Plugins' site components:**
    - **Booking:**
      - a live region only for the status message, not the whole list of times;
      - focus moves to the error;
      - a translated honeypot label, with logical positioning.
    - **ProductGrid:** add buttons name their product; a live region for "added".
    - **Cart:**
      - a real table (caption, `th`, `thead`) and a live region for totals only;
      - theme colours on its quantity inputs;
      - responsive rows.
    - **AddToCart:** stock and "added" messages kept apart.
    - **OrderStatus:** says so when it gives up.

    **Done** (shade-plugin-commerce#9, shade-plugin-appointments#11). OrderStatus also says so when the address has
    no order (no id, or a 404). The commerce blocks use `shade-container` (step 10's class).
15. **Accessibility tests extended:** `shade-site/e2e/a11y.spec.ts` gets:
    - a background Hero and a Section with a background image;
    - the language switcher and the cart;
    - the open header dropdown;
    - the consent banner.

    The admin's axe run (`e2e/tests/zz-a11y.spec.ts`) covers the screens with new states (empty, error) where it can.

    **Done.** The site's test content (core's `e2e/site-server.ts`) gained a background Hero and a Section with an
    image on `/nieuws`, and a menu item with a dropdown. The cart and the booking form are checked in the plugins' own
    site tests (`expectAccessible` from `@shadecms/e2e/a11y`), since the site's tests run without the plugins; the
    booking test also checks that the focus goes to the times. The empty and error states are checked in
    `e2e/tests/lists.spec.ts`. That found one problem: the subtle error alerts' red text was 4:1 on its tint, so
    `app.config.ts` now gives subtle alerts' title and description the normal text colours (every one, 14 of them error alerts).

## Phase 4: Close
16. **Final screenshots and docs:**
    - Final screenshots of every admin screen and site page, sent to Dimitri, before and after.
    - Roadmap and docs updated.
    - The workspace submodules moved to the merged commits.
    - The layer map artifact checked: the architecture test must stay at 0 layer lines throughout.

    **Done.** The final screenshots (69, the same set as the baseline) were compared with it side by side and sent to
    Dimitri. They show:
    - the pager gone from single-page lists;
    - the Admin and Extensions sidebar groups;
    - the page editor's notice on phones, and its outline title no longer cut off;
    - the entry editor's navbar fitting on phones;
    - the consent banner no longer taking the focus;
    - the site otherwise unchanged by the style merge.

    One new finding: the header's dropdowns showed the browser's triangle (the site's test content had no dropdown
    before step 15). They have a chevron now, turned when open. The architecture baseline stayed at 0 layer lines and
    0 cycles; no step of this plan touched it.

## Files most touched
- **Admin:**
  - `apps/admin/app/layouts/default.vue`;
  - new `apps/admin/app/components/list/*`;
  - `shade/shade/features/*/admin/pages/*.vue` (every list screen);
  - `apps/admin/app/error.vue`;
  - `shade/shade/features/plugin-manager/shared/admin-host.ts`;
  - each plugin's `admin/*.vue`.
- **Blocks:** `packages/client/src/html.ts`, `packages/client/src/blocks.css`, `packages/astro/src/blocks/**`, `packages/astro/src/site/*`.
- **Site:** `shade-site/src/layouts/Base.astro`, `shade-site/src/scripts/preview-bridge.ts`.
- **Framework packages:** `packages/next|nuxt|sveltekit/src/*`.
- **Plugins:** each plugin's `site/*.astro`.
- **Dependencies:** every `package.json` with frontend dependencies, plus both lockfiles.

## Verification
- **Every PR:** the core and workspace checks listed at the top. No step adds to the architecture baseline.
- **New tests:**
  - the block parity test (Astro vs `html.ts`);
  - e2e for list empty, error and pager behaviour (one list screen with a forced failed request);
  - the sidebar staying within the viewport;
  - an unsaved-changes guard on settings;
  - the extended site a11y paths.
- **Screenshots** at 1440 and 390 wide after each phase, compared with the Phase 0 baseline, so Dimitri can see each change.

## Effort, roughly
- Phase 1: half a day, plus a day for the majors.
- Phase 2: 3–4 days.
- Phase 3: 3–4 days, mostly the markup and style merge (step 10).
- About 8–10 working days in all, in about 18 PRs plus their docs PRs.
