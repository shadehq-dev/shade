# Theme and site settings

The theme is the site's design: its colours, fonts and sizes. Every block on the website takes its look from the
theme, so changing a colour once changes it everywhere. The site settings hold what the whole site shares: its
name and address, the default search-engine texts, its languages and the deploy webhook that rebuilds the site.
Both are edited by admins and are baked into the static site, so saving a change rebuilds it.

Decision [0018](../decisions/0018-layered-design.md) layers the design: the theme first, the client's own CSS on top.

**Custom CSS** (the last card on the Theme screen, `theme.update`): the client's own CSS, saved on its own with
*Save CSS*, and written on every page of the site as the last stylesheet (`<style data-client-css>` at the end of
`<body>`), so it wins over the theme and the blocks' styles. At most 100,000 characters; `</style` is refused and
`</` is escaped on output, so it can never close its element. The site's Content-Security-Policy lets it use only
the site's own files and fonts. Saving rebuilds the site. Stored in `theme.custom_css` (migration
`0024_client_css.sql`); `GET`/`PUT /api/theme/css`; `PublicSiteData.clientCss`. Audited as `theme.update`
"Changed the custom CSS". **Previewed while typing** (decision 14): the Theme screen's preview gets the unsaved CSS
over the bridge (message `css`, checked like saving it) and puts it where the site's own goes. The promise to CSS
authors: the theme variables are stable, block markup and class names are not; the help text says to check custom
CSS after an update.

## What users can do

Admins:
- Change the theme's design tokens: 9 colours, 3 font stacks, the type scale, spacing unit, corner radius and
  container width.
- See the site's home page next to the form, following every unsaved change live, before saving.
- Reset the form to the default theme (nothing is saved until **Save**).
- Change the site name, site URL and default SEO (title template, description, social image).
- Set the site's languages: a default language and up to 20 others, each hidden ("Being prepared") or visible.
  See [Languages](languages.md) for what that means for content.
- Set, replace or clear the deploy webhook URL that rebuilds the site.

Editors and AI users:
- Nothing on these screens. They can read the theme (the site build and previews need it) and the list of
  languages (for the language switch), but not change them.

## Who may do it

| Action | Permission | Roles |
| --- | --- | --- |
| Read the theme | `theme.read` | admin, editor, ai |
| Change the theme | `theme.update` | admin |
| Get the theme editor's preview link | `theme.read` + `pages.read` | admin, editor, ai (only admins see the screen) |
| Read the site settings (the webhook masked) | `settings.read` | admin |
| Read the site's name, URL and languages (`GET /api/settings/public`, decision 15) | `pages.read` | admin, editor, ai |
| Change the site settings | `settings.update` | admin |
| Read the languages | `pages.read` | admin, editor, ai |

Over MCP, `theme.update`, `settings.read` and `settings.update` are on the list of actions that may never be
reachable, whatever the ai role is granted later (`MCP_FORBIDDEN_ACTIONS` in `shade/features/ai/server/mcp/tools.ts`).

## In the admin

Both screens sit in the sidebar's admin group. Keyboard shortcuts: `g t` opens the theme, `g s` the settings.

### Theme (`/theme`)

Sidebar entry **Theme** (palette icon), shown to users with `theme.update`. The dashboard also has a Theme
shortcut for them.

A full-page editor: the form on the left, the site's home page on the right.

- **Colours**: Primary, Text on primary, Secondary, Accent, Background, Surface, Text, Muted text, Border. Each is
  a hex text field with a swatch that opens a colour picker.
- **Fonts**: Headings, Body, Monospace, as CSS font stacks (for example `Georgia, serif`). To use a web font,
  put its family name first: `"Inter", system-ui, sans-serif`.
- **Web fonts** (`data-testid="web-fonts"`): the theme's self-hosted fonts, at most 12. *Add a web font* opens the
  media library with WOFF2 files only (upload one there). Each row has a **Family** (letters, digits, spaces and
  dashes; it starts as the file's name), a **Weight** (*Every weight (variable)* = 100–900, *Regular* = 400,
  *Bold* = 700), a **Style** (*Upright*, *Italic*), the file name and a remove button. Add a font twice under one
  family for its bold or italic file. The card reminds editors to check that the font's licence allows use on a
  website.
- **Sizing**: Base font size (px), Type scale ratio, Spacing unit (px), Corner radius (px), Container width (px),
  as number fields with the limits below.
- Header buttons: **Reset to defaults** (asks "Reset the theme to its defaults?") and **Save**, which is disabled
  until something changed. After saving: "Theme saved" with "The site will rebuild."
- **Live preview**: on opening, the admin asks for a preview link (`POST /api/theme/preview`) to the home page
  (or, if there is none, the most recently changed page) in the site's `/preview`, in the default language. The
  page is shown in an iframe. Every change to the form is sent to it 150 ms later as a bridge `theme` message,
  but only once all tokens are valid (a half-typed colour waits). When the preview (re)loads and says `ready`,
  the current tokens are sent again. If the site has no pages yet, the panel shows "No preview" with "Create a
  page first to preview the theme". The preview is only shown on large screens.
- Users without `theme.update` who open `/theme` get the form read-only, without the buttons.

### Settings (`/settings`)

Sidebar entry **Settings** (gear icon), shown to users with `settings.read`. One form with four cards and one
**Save** button. Only the top-level sections that changed are sent; if nothing changed, the toast says "Nothing
changed". After saving: "Settings saved", plus "The site will rebuild." unless only the webhook changed.

- **Site**: Site name, Site URL ("Public URL of the website, without trailing slash."), both required, and **Time
  zone** (a searchable list of every time zone the browser knows; "Opening hours and bookings are in this time zone,
  and analytics count days in it."; decision 2).
- **Languages**: Default language ("Fixed once there is content"), Other languages with a code field, the
  language's name next to it, a **Visible** / **Being prepared** switch and a remove button; **Add language**.
  Details in [Languages](languages.md).
- **Default SEO**: Title template ("%s is replaced by the page title."), Default description, Default social image
  (an image field, cropped 1200/630).
- **Deployment** ("Called after publishing to rebuild the site."): Deploy webhook URL. The API only ever sends it
  masked, as `https://host/••••••••` (`maskWebhook`), with a **Replace** button; replacing clears it and opens an
  empty field. Sending the mask back keeps the stored URL. An empty field means no automatic deploys.

The **Theme** screen is for those who may change the theme (`theme.update`, admins): its route refuses others
("You do not have access to this page."), like the sidebar hides it. Its live preview is hidden below the `lg`
breakpoint, so on small screens the theme is edited without it.

The admin texts are in English and Dutch (`shade/features/settings/admin/locales`).

## On the website

- **Theme as CSS variables.** At build time the site fetches the theme with the site data and `Base.astro` puts
  one `<style>` rule in every page's `<head>`: `themeToCss(site.theme)` from `shade/blocks/theme.ts`, for example
  `:root{--color-primary:#2563eb;…}`. The variables are:
  - colours: `--color-primary`, `--color-primary-contrast`, `--color-secondary`, `--color-accent`,
    `--color-background`, `--color-surface`, `--color-text`, `--color-muted`, `--color-border`;
  - fonts: `--font-heading`, `--font-body`, `--font-mono`;
  - type scale: `--text-xs` to `--text-5xl` (9 steps), each `base × ratio^step` in `rem`; `--text-3xl` and larger
    use `clamp()` so big headings shrink on small screens;
  - spacing: `--space-1`, `-2`, `-3`, `-4`, `-6`, `-8`, `-12`, `-16`, `-24`, `-32`, each N × spacing unit in `rem`;
  - `--radius` and `--container` in px.
- Blocks and the site's base styles (`apps/site/src/styles/base.css`) use only these variables. This is the full
  contract between theme and blocks (architecture rule: blocks never hard-code colours, fonts or spacing).
- **In the preview**, the bridge script (`apps/site/src/scripts/preview-bridge.ts`) applies a `theme` message as
  a second rule in `<style id="shade-theme-preview">`, after the saved theme, so the unsaved tokens win.
- **Settings on the site**: the site name is used for `og:site_name` (and the header); the site URL for canonical
  URLs, `hreflang` links and the sitemap. Each page's `<title>` is the title template with `%s` replaced by the
  page's SEO title or its title; a page without its own description or social image uses the defaults. The
  public site data leaves out `deployWebhookUrl` and `defaultSeo` (`PublicSettings`); the defaults are applied on
  the server when a page is resolved.

## Rules and limits

Theme (`ThemeTokens` in `shade/features/settings/shared/theme.ts`):

| Token | Rule | Default |
| --- | --- | --- |
| 9 colours | Hex, 3 or 6 digits (`#1a2b3c`); no alpha, no names | blue primary `#2563eb`, white background |
| 3 fonts | 1–200 characters; letters, digits, spaces, commas, quotes, hyphens only | system-ui / ui-monospace stacks |
| Base font size | 12–24 px | 16 |
| Type scale ratio | 1.05–1.618 (editor step 0.005) | 1.25 |
| Spacing unit | whole px, 2–16 | 4 |
| Corner radius | 0–48 px | 8 |
| Container width | whole px, 640–1920 (editor step 10) | 1200 |

- The colour and font patterns are what keep the generated CSS safe from injection (a value such as
  `red;}body{` is refused); the code says never to relax them.
- The editor always sends the whole theme (`PUT`). Saving the same values again writes nothing, records nothing
  and does not rebuild.
- A stored theme missing newer keys is filled in per section from the defaults; an unreadable one falls back to
  the default theme.

Settings (`SiteSettings` in `shade/features/settings/shared/settings.ts`):
- Site name: 1–120 characters, trimmed. Site URL: a valid URL without trailing slash. Time zone: an IANA name the
  server knows (`Europe/Amsterdam` by default), else VALIDATION "Unknown time zone".
- Title template: at most 120 characters and must contain `%s`. Description: at most 320 characters. Image:
  optional.
- Webhook: a valid URL or empty.
- Languages: codes like `nl`, `en` or `nl-BE`; each only once; at most 20 others. The default language cannot
  change once any collection has an entry (CONFLICT: "every stored text is in it").
- Saving is a partial update (`PATCH`): only the sections sent change; `defaultSeo` is merged one level deep, then
  the whole result is validated again. Fields not sent are never reset (a missing webhook does not wipe it). The route
  hands the body to the service as sent (`rawBody`): parsing it there with the partial schema filled in defaults, so
  until October 2026 saving any setting on the Settings screen wiped the webhook and the other languages' texts.
- Site name and default SEO can differ per language (`translations`, known issue 3.7).
- A stored settings row from before multi-language (a single `locale`) is read as that default language.

Rebuilds:
- A theme change, or a settings change other than the webhook alone, requests a deploy after the save commits.
  Requests are debounced (30 seconds, at most 2 minutes) into one webhook call, and nothing happens if no webhook
  is set. See `shade/features/publishing/server/deploy.ts`.

Audit: `theme.update` and `settings.update` entries with the changed paths (for example `colors.primary`). The
webhook URL is never written to the audit log, only that it changed.

Media: an image used as the default social image counts as in use ("Site settings"), so it cannot be deleted.

## For developers

- `shade/features/settings/shared/theme.ts`: `ThemeTokens`, `HexColor`, `FontStack`, `DEFAULT_THEME`.
- `shade/features/settings/shared/settings.ts`: `SiteSettings`, `UpdateSiteSettingsInput`, `Languages`,
  `LanguageCode`, `DEFAULT_SETTINGS`, and the `Deploy` log types.
- `shade/features/settings/server/settings.ts`: `getTheme`, `updateTheme`, `getSettings`, `updateSettings`,
  `getLanguages`; unchecked `readSiteSettings` and `readLanguages` for other services (public read models,
  entries, the deploy trigger).
- `shade/features/settings/server/settings.sql.ts`: tables `theme` (`tokens` jsonb) and `settings` (`values`
  jsonb), each a single row with `id = 1` (check constraint); no row means the defaults.
- `shade/features/settings/admin/pages/theme.vue`, `settings.vue`; `admin/composables/useLanguages.ts`.
- `shade/blocks/theme.ts`: `themeToCssVariables`, `themeToCss`, `TEXT_STEPS`, `SPACE_STEPS`.
- `shade/features/publishing/server/public.ts`: `getPublicSite` (theme and public settings for the site),
  page SEO resolution with the defaults, `createThemePreviewLink`.
- `shade/features/publishing/shared/bridge.ts`: the `theme` message (admin → preview), validated with
  `ThemeTokens`.
- `apps/site/src/layouts/Base.astro` (theme rule, SEO tags), `apps/site/src/scripts/preview-bridge.ts`
  (`applyTheme`).

API routes (`apps/admin/server/app/routes/admin/content.ts`):

| Method | Path | Service |
| --- | --- | --- |
| GET | `/api/theme` | `getTheme` |
| PUT | `/api/theme` | `updateTheme` (full `ThemeTokens`) |
| POST | `/api/theme/preview` | `createThemePreviewLink` → `{ token, url, expiresAt }` |
| GET | `/api/settings` | `getSettings` |
| PATCH | `/api/settings` | `updateSettings` (`UpdateSiteSettingsInput`) |
| GET | `/api/languages` | `getLanguages` |

See [../architecture.md](../architecture.md) for the feature layout.

## Tests

- `shade/blocks/theme.test.ts` (unit): every variable is emitted (33 in total) with the right values, large
  headings use `clamp()`, and `themeToCss` produces one rule.
- `shade/features/settings/server/settings.test.ts` (Postgres): defaults without a row, a repeat save does not
  deploy twice, a CSS-injecting colour is refused, a title template without `%s` is refused, a webhook-only change
  does not rebuild; the webhook only ever masked, and the mask sent back keeps it; editors and AI read the public
  settings, not the rest.
- `apps/admin/server/app/routes/admin/content.test.ts`: `PATCH /api/settings` with only the site name keeps the
  webhook and the other languages' texts (failed before the fix).
- `shade/features/settings/server/languages.test.ts` (Postgres): languages start as Dutch only and editors can
  read them; adding hidden languages, each once; reading an old `locale`; the default language is fixed once there
  is content.
- `shade/features/publishing/server/public.test.ts` (Postgres): the theme preview link is NOT_FOUND without
  pages, uses the most recent page without a home page, and the home page when there is one.
- `e2e/site-tests/site.spec.ts`, "follows the theme editor in the preview": a `theme` message sent to the
  `/preview` iframe changes `--color-primary` and the heading font; a `css` message applies custom CSS, and CSS
  that could not be saved is ignored.
- `e2e/tests/theme.spec.ts`: editing, resetting and saving the theme; editors refused the screen but able to read
  the public settings; saving the site name with the webhook shown masked and kept.
- `e2e/tests/languages.spec.ts`: adding a language on the Settings page.
- `e2e/tests/zz-a11y.spec.ts`: accessibility checks on `/theme` and `/settings`.

## Web fonts on the site

- Saving checks that every web font is a WOFF2 file in the media library ("Choose a WOFF2 font file from the media
  library"). `ThemeTokens.webFonts`: `{ family, mediaId, weight, style }`.
- The public site data (`getPublicSite`) carries `fontFaces`: each font's family, weight, style and file address.
  The layout writes them as `@font-face` rules (`fontFacesCss` in `shade/blocks/theme.ts`) before the theme's
  variables, with `font-display: swap` (text shows at once in the fallback font). Families and addresses that could
  end the rule are left out.
- The build copies the font files into the site (`/media/…`) like images, so visitors never load anything from the
  CMS or from a font service: no third-party requests, nothing to mention in a cookie or privacy notice.
- The preview gets the fonts with the bridge's `theme` message (`fontFaces`), so a font added on the screen shows
  before saving. It loads them from the CMS's `/uploads` (CORS, see the media page); the Content-Security-Policy
  allows fonts from the site and from the media address (`font-src`).
- Tests: `media.test.ts` (WOFF2 uploads, the theme refusing an image, usage and delete), `public.test.ts`
  (`fontFaces`), `shade/blocks/theme.test.ts` (`fontFacesCss`), `e2e/tests/theme.spec.ts` (adding, saving and
  removing a font; CORS on the file) and `e2e/site-tests/site.spec.ts` (the built site serves the font itself).

## Open points

None known.

