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
- `consent.head: '<key>'`: the category that gates the plugin's site head part, required when it has categories and a
  head part (`validateFolder`); published as the category's `head: true`.
- Core: `shade/features/consent/` with `shared/consent.ts` (schemas, `siteText`; its front door is `shared/index.ts`),
  `server/consent.ts` (`publicConsentCategories(locale)`, front door `server/index.ts`, used by `getPublicSite` as `site.consent`).
- The banner (not in this folder): `packages/client/src/consent/` (`@shadestack/client/consent`): `banner.ts`
  (`consentBannerHtml`, `consentSettingsLinkHtml`), `runtime.ts` (`startConsent`: the buttons, the stored choice,
  activating `<template data-shade-consent>` head parts, withdrawal), `store.ts`, `cookies.ts`, `consent.css` and
  `conformance.ts` (the fixture). The wrappers: `packages/astro/src/site/ConsentBanner.astro`, `ConsentSettingsLink.astro`
  and `ConsentGate.astro`; `packages/next/src/consent.tsx`; `packages/nuxt/src/consent.ts` (the module registers
  `<ShadeConsentBanner>` and `<ShadeConsentSettingsLink>`); `packages/sveltekit/src/ConsentBanner.svelte` and
  `ConsentSettingsLink.svelte`. The site's layout (`site/src/layouts/Base.astro`) gates plugin heads and renders the
  banner and the footer's link.
- Embeds (decision 0018 point 6, batch B3c): the `shade:embed` widget (`packages/tree/src/widgets.ts`, its markup
  `embedMarkup` and `embedOrigin` in `packages/render/src/widgets.ts`, resolved in `resolve-widget.ts` against the
  render's `consent` input, which `renderInputFor` fills from the site data) and `consentEmbedHtml` for pages written by
  hand (`packages/client/src/consent/embed.ts`); the runtime makes the frame (`loadEmbed`, `activateEmbeds`,
  `shadeConsent.grant` in `runtime.ts`). Tests: the render conformance fixture `consent embed` (every framework, and
  `packages/client/test/consent/embed.test.ts` against it), and `site/e2e/site.spec.ts`, "an outside video waits
  behind its notice …" (the website plugin's Vimeo embed: load this one, always allow).

## Tests

- `shade/test/features/consent/shared/consent.test.ts`: Dutch texts on Dutch pages (any region or case), English on
  every other; a category needs a lowercase key and both languages; a form's consent text is trimmed and at most 300
  characters.
- `packages/client/test/consent/`: the store (a choice per category and version, a new or changed category asks
  again, broken data ignored, withdrawn categories), the cookies withdrawal expires, the banner's markup (equal buttons,
  nothing ticked, escaped details).
- The conformance fixture in each framework: `packages/astro/test/site/consent.test.ts` (with `ConsentGate`),
  `packages/next/test/consent.test.tsx`, `packages/nuxt/test/consent.test.ts`, `packages/sveltekit/test/consent.test.ts`.
- `shade/test/features/consent/server/manifest.test.ts`: site sources each covered by a category or an exemption;
  hosts the sources do not name; both declared; a head part found and refused without consent; the entry's lines; the
  version changing with anything declared and not with key order. The analytics plugin (`test/plugin.test.ts`) and
  `package-probe` are exempt; `test-consent` declares a full category.
- `shade/test/kernel/plugins/loader.test.ts`: invalid and duplicate categories are refused; the site gets the
  categories of plugins that are on, in the page's language, and none when the plugin is off.
- `site/e2e/site.spec.ts`, "consent banner: …": the banner asks with nothing ticked; saving a choice sends
  `shade:consent` and stores it in the browser only; the next page does not ask again and `shadeConsent.has` is true;
  the three buttons look the same; the footer's *Privacy-instellingen* reopens it with the choice (the floating button
  stays hidden); *Alleen noodzakelijk* takes it back, expires the category's own cookie and reloads; without the
  footer's link the floating button shows; English on English pages. "a plugin's head part waits inert …": the
  fixture's head part is a template until allowed, then its inline script runs under the page's policy.
  The category comes from `shade/test/testing/fixtures/plugins/test-consent`, a fixture plugin the site tests install as
  a package (see [Writing a plugin](https://docs.shadehq.dev/developers/plugins/background-and-services#consent)). The other site tests
  start with a choice already made, so the banner covers nothing they click.
- `site/e2e/a11y.spec.ts`: every page is checked with axe while the banner is open.

## Behaviour in detail

Facts the guide used to give, kept here for developers.

- The visitor's choice is stored in localStorage under the key `shade-consent` (the categories asked about, the ones
  allowed, and when); if storage is blocked, the choice holds for the current page.
