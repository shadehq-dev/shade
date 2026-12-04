# Consent banner

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

What [Consent banner](https://docs.shadehq.dev/guide/people-and-security/consent) in the docs is made of in the code, and its tests.

## Code

- A module declares its categories in the manifest:
  `consent: { categories: [{ key, label, description, purpose, hosts?, cookies?, privacyUrl?, needsProof? }] }`
  (`cookies: [{ name, firstParty, duration: 'session' | { days } }]`), or `consent: { exempt: { reason } }`
  (`shared/consent.ts`: `ConsentCategory`, `ConsentExemption`). `label`, `description` and `purpose` are message keys
  (`ConsentMessageKey`: 1 to 200 letters, digits, `.`, `-` and `_`) into the module's locale files,
  `locales/<language>.json` (batch ES2): a third language is one more file. The manifest part (`server/manifest.ts`)
  refuses a category whose texts are not keys, without a purpose or a lowercase key, a category twice, hosts without a
  `privacyUrl`, a host its site `allowedSources` do not name, a site source no category loads from (unless exempt), and
  both categories and an exemption. Its `validateFolder` refuses a key missing from `locales/en.json`, and a site head
  part (`site/index.ts` exporting `head`, `hasSiteHead`) without categories or an exemption: `folderProblems` in
  `shade-module build` and `loadModules`.
- The categories or the exemption are lines of the `consent` capability entry (`capabilityLines`, registered here),
  declared as `capabilities: { consent: {} }`: the install consent, the Modules page and the approval show them.
- Each category's version: `consentCategoryVersion`, a SHA-256 of everything it declares with its texts in every
  language of its module's files (`resolveConsentTexts`; keys sorted), 16 hex digits, given to the site with the
  category (`PublishedConsentCategory.version`): a changed or new language file asks visitors again.
- Its site script checks `window.shadeConsent?.has('<plugin>.<key>')` and listens for `shade:consent` on
  `document` (`event.detail.granted`) before loading anything.
- `consent.head: '<key>'`: the category that gates the module's site head part, required when it has categories and a
  head part (`validateFolder`); published as the category's `head: true`.
- `consent.askWhen(ctx)` (decision 0017 point 7, batch B3d): beside an exemption, the categories an owner may choose
  to ask for; `askWhen` answers, as the module, whether they apply now (refused without both an exemption and
  categories, and both without it). The entry's lines show both.
- Core: `shade/features/consent/` with `shared/consent.ts` (schemas, among them `ConsentText` and `GivenConsent`,
  the consent a module's form records, which stay in core when forms are a module: decision 0002 points 9.3 and 9.8;
  its front door is `shared/index.ts`),
  `server/consent.ts` (`activeConsentCategories(ctx)`: the categories of modules that are on, a module with `askWhen`
  only while it asks or when asking fails; `publicConsentCategories(categories, locale, siteDefault)`: each text from
  its module's file for the page's language, its primary code, the site's default language or English
  (`messagesFrom`); `siteConsent(ctx, locale)`, which reads the site's default language through the settings' front
  door, used by `getPublicSite` as `site.consent` and `site.consentConfiguration`; front door `server/index.ts`).
- Proof (decision 0017 point 6, batch B3d): `server/proof.ts` with the tables in `server/consent.sql.ts`
  (`consent_configurations`, `consent_receipts`). `recordConsentConfiguration` logs a new configuration (a hash of the categories and SHADE's
  version; each category with its texts in every language) when the site first reads it, closing the live one, under an advisory lock; `storeConsentReceipt` keeps a
  receipt that answers exactly the configuration's categories and versions where one needs proof (the account API's
  `POST /api/v1/account/consent-receipt`, rate limit `consent.receipt`, the account of a signed-in caller only);
  `findConsentReceipts` and `eraseConsentReceipts` by receipt id (`settings.update`, audited as `privacy.erase` on a
  `consent-receipt` without the id) and `listConsentConfigurations` (`settings.update`; the newest 100) for the Privacy screen
  (`features/privacy/admin/pages/privacy.vue`; admin API `POST /api/consent/receipts/find`, `…/erase`,
  `GET /api/consent/configurations`). A signed-in user's receipts are account data (`registerAccountData`,
  `consent-receipts`); retention kind `consent-receipts`, fixed at 3 years (`RECEIPT_DAYS`). In the browser: the
  banner's `configuration` and `accountApiUrl` options (`ConsentBannerOptions`), the receipt id kept with the choice
  (`ConsentChoice.receiptId`), `receiptBody`, and the reference shown in the settings (`data-consent-receipt`).
- The banner (not in this folder): shade-frontend's `packages/client/src/consent/` (`@shadestack/client/consent`): `banner.ts`
  (`consentBannerHtml`, `consentSettingsLinkHtml`), `runtime.ts` (`startConsent`: the buttons, the stored choice,
  activating `<template data-shade-consent>` head parts, withdrawal), `store.ts`, `cookies.ts`, `consent.css` and
  `conformance.ts` (the fixture, in German words: `SITE_WORDS_FIXTURE`). The banner says the words it is given, the
  site data's `words.consent` (batch ES2b); no package chooses a language. The wrappers: shade-frontend's `packages/astro/src/site/ConsentBanner.astro`, `ConsentSettingsLink.astro`
  and `ConsentGate.astro`; shade-frontend's `packages/next/src/consent.tsx`; shade-frontend's `packages/nuxt/src/consent.ts` (the module registers
  `<ShadeConsentBanner>` and `<ShadeConsentSettingsLink>`); shade-frontend's `packages/sveltekit/src/ConsentBanner.svelte` and
  `ConsentSettingsLink.svelte`. The site's layout (`site/src/layouts/Base.astro`) gates module heads and renders the
  banner and the footer's link.
- Embeds (decision 0017 point 6, batch B3c): the `shade:embed` widget (shade-frontend's `packages/tree/src/widgets.ts`, its markup
  `embedMarkup` and `embedOrigin` in shade-frontend's `packages/render/src/widgets.ts`, resolved in `resolve-widget.ts` against the
  render's `consent` input, which `renderInputFor` fills from the site data) and `consentEmbedHtml` for pages written by
  hand (shade-frontend's `packages/client/src/consent/embed.ts`); the runtime makes the frame (`loadEmbed`, `activateEmbeds`,
  `shadeConsent.grant` in `runtime.ts`). Tests: the render conformance fixture `consent embed` (every framework, and
  shade-frontend's `packages/client/test/consent/embed.test.ts` against it), and `site/e2e/site.spec.ts`, "an outside video waits
  behind its notice …" (the website module's Vimeo embed: load this one, always allow).
  The frame is lazy, named by its title, with a referrer policy, an `allow` list and a sandbox. The website module's
  categories are `website.youtube` (through youtube-nocookie.com), `website.vimeo` and `website.maps` (OpenStreetMap),
  with its "Video or map" starter turning a pasted watch or share link into the embed address.

## Tests

- `shade/test/features/consent/shared/consent.test.ts`: a category needs a lowercase key and its texts as message
  keys; a form's consent text is trimmed and at most 300 characters.
- `shade/test/features/consent/server/consent.test.ts`: the texts in the page's language from the module's files, else
  the site's default, else English; a `de.json` (`setModuleMessages`) gives German pages German texts and a new version.
- shade-frontend's `packages/client/test/consent/`: the store (a choice per category and version, a new or changed category asks
  again, broken data ignored, withdrawn categories), the cookies withdrawal expires, the banner's markup (equal buttons,
  nothing ticked, escaped details).
- The conformance fixture in each framework: shade-frontend's `packages/astro/test/site/consent.test.ts` (with `ConsentGate`),
  shade-frontend's `packages/next/test/consent.test.tsx`, shade-frontend's `packages/nuxt/test/consent.test.ts`, shade-frontend's `packages/sveltekit/test/consent.test.ts`.
- `shade/test/features/consent/server/manifest.test.ts`: site sources each covered by a category or an exemption;
  hosts the sources do not name; both declared; a head part found and refused without consent; texts missing from
  `locales/en.json`; the entry's lines; the version changing with anything declared, a language file's text or a new
  language file, and not with key order. The analytics module (`test/module.test.ts`) and
  `package-probe` are exempt; `test-consent` declares a full category, its texts in `locales/en.json` and `nl.json`.
- `shade/test/features/consent/server/proof.test.ts`: a configuration logged once per stretch it is live, also when
  two readers see it at once; a receipt only for a choice answering the configuration where a category needs proof,
  with nothing else kept; found and erased by its id, admins only, audited without it; erased with the account; 3
  years, fixed. The `askWhen` cases are in `manifest.test.ts`, and analytics' setting in its own tests.
- `e2e/tests/privacy.spec.ts`, "an admin finds and deletes a visitor's consent receipts …": receipts sent through the
  account API with the published configuration, found by their reference on the Privacy screen, deleted, and the
  banner's versions listed.
- `shade/test/kernel/modules/loader.test.ts`: invalid and duplicate categories are refused; the site gets the
  categories of modules that are on, in the page's language, and none when the module is off.
- `site/e2e/site.spec.ts`, "consent banner: …": the banner asks with nothing ticked; saving a choice sends
  `shade:consent` and stores it in the browser only; the next page does not ask again and `shadeConsent.has` is true;
  the three buttons look the same; the footer's *Privacy-instellingen* reopens it with the choice (the floating button
  stays hidden); *Alleen noodzakelijk* takes it back, expires the category's own cookie and reloads; without the
  footer's link the floating button shows; English on English pages; the category needs proof, so saving also sends
  a receipt (204, only its id, the configuration and the choices) and the settings show its reference. "a module's head part waits inert …": the
  fixture's head part is a template until allowed, then its inline script runs under the page's policy.
  The category comes from `shade/test/testing/fixtures/modules/test-consent`, a fixture module the site tests install as
  a package (see [Writing a module](https://docs.shadehq.dev/developers/modules/background-and-services#consent)). The other site tests
  start with a choice already made, so the banner covers nothing they click.
- `site/e2e/a11y.spec.ts`: every page is checked with axe while the banner is open.

## Behaviour in detail

Facts the guide used to give, kept here for developers.

- Withdrawal expires each first-party cookie the category declared, by its exact name or, for `name*`, by prefix.
- The banner's contrast check is `consentContrastIssues` in shade-frontend's `@shadestack/styles`, run when the
  website module saves a site's styles or theme.
- The visitor's choice is stored in localStorage under the key `shade-consent` (the categories asked about, the ones
  allowed, and when); if storage is blocked, the choice holds for the current page.
