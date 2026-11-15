# Consent banner

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

What [Consent banner](https://docs.shadehq.dev/guide/users-and-security/consent) in the docs is made of in the code, and its tests.

## Code

- A plugin declares its categories in the manifest:
  `consent: { categories: [{ key, label, description, purpose, hosts?, cookies?, privacyUrl?, needsProof? }] }` (texts
  `{ nl, en }`; `cookies: [{ name, firstParty, duration: 'session' | { days } }]`), or `consent: { exempt: { reason } }`
  (`shared/consent.ts`: `ConsentCategory`, `ConsentExemption`). The manifest part (`server/manifest.ts`) refuses a
  category without both languages, a purpose or a lowercase key, a category twice, hosts without a `privacyUrl`, a
  host its site `allowedSources` do not name, a site source no category loads from (unless exempt), and both
  categories and an exemption. Its `validateFolder` refuses a site head part (`site/index.ts` exporting `head`,
  `hasSiteHead`) without categories or an exemption: `folderProblems` in `shade-plugin build` and `loadPlugins`.
- The categories or the exemption are lines of the `consent` capability entry (`capabilityLines`, registered here),
  declared as `capabilities: { consent: {} }`: the install consent, the Plugins page and the approval show them.
- Each category's version: `consentCategoryVersion`, a SHA-256 of everything it declares (keys sorted), 16 hex digits,
  given to the site with the category (`PublishedConsentCategory.version`).
- Its site script checks `window.shadeConsent?.has('<plugin>.<key>')` and listens for `shade:consent` on
  `document` (`event.detail.granted`) before loading anything.
- Core: `shade/features/consent/` with `shared/consent.ts` (schemas, `siteText`; its front door is `shared/index.ts`),
  `server/consent.ts` (`publicConsentCategories(locale)`, front door `server/index.ts`, used by `getPublicSite` as `site.consent`),
  `packages/astro/src/site/ConsentBanner.astro` and `consent-store.ts` (the stored choice; not in this folder). The layout
  (`site/src/layouts/Base.astro`) renders the banner.

## Tests

- `shade/test/features/consent/shared/consent.test.ts`: Dutch texts on Dutch pages (any region or case), English on
  every other; a category needs a lowercase key and both languages; a form's consent text is trimmed and at most 300
  characters.
- `packages/astro/test/site/consent-store.test.ts`: a choice is kept; a new category asks again; broken data
  is ignored; grants for categories that are gone are dropped.
- `shade/test/features/consent/server/manifest.test.ts`: site sources each covered by a category or an exemption;
  hosts the sources do not name; both declared; a head part found and refused without consent; the entry's lines; the
  version changing with anything declared and not with key order. The analytics plugin (`test/plugin.test.ts`) and
  `package-probe` are exempt; `test-consent` declares a full category.
- `shade/test/kernel/plugins/loader.test.ts`: invalid and duplicate categories are refused; the site gets the
  categories of plugins that are on, in the page's language, and none when the plugin is off.
- `site/e2e/site.spec.ts`, "consent banner: …": the banner asks with nothing ticked; saving a choice sends
  `shade:consent` and stores it in the browser only; the next page does not ask again and `shadeConsent.has` is true;
  *Privacy-instellingen* reopens it with the choice; *Alleen noodzakelijk* takes it back; English on English pages.
  The category comes from `shade/test/testing/fixtures/plugins/test-consent`, a fixture plugin the site tests install as
  a package (see [Writing a plugin](https://docs.shadehq.dev/developers/plugins/background-and-services#consent)). The other site tests
  start with a choice already made, so the banner covers nothing they click.
- `site/e2e/a11y.spec.ts`: every page is checked with axe while the banner is open.

## Behaviour in detail

Facts the guide used to give, kept here for developers.

- The visitor's choice is stored in localStorage under the key `shade-consent` (the categories asked about, the ones
  allowed, and when); if storage is blocked, the choice holds for the current page.
