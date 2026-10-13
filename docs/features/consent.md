# Consent banner

A banner on the site that asks visitors for permission before plugins load something that needs it: an
embedded map, a video, a tracking pixel. SHADE's own parts need no consent (cookie-free analytics, the necessary
sign-in cookie), so a site without such plugins shows no banner. See
[decision 0027](../decisions/0027-consent-banner.md).

## What a visitor can do

- Read what each category is for, tick the ones they allow, and choose *Only necessary*, *Save choice* or
  *Allow all*. Nothing is ticked beforehand and nothing loads before they choose.
- Reopen it later with the *Privacy settings* button in the bottom corner, and change their choice.

## Screens

The banner sits at the bottom of every page, as a region named by its heading:

| | Dutch | English |
| --- | --- | --- |
| Heading | Jouw privacy | Your privacy |
| Text | Deze site gebruikt alleen wat nodig is. Voor de onderdelen hieronder vragen we eerst je toestemming; je kunt je keuze altijd aanpassen. | This site only uses what it needs. For the parts below we ask your permission first; you can change your choice at any time. |
| Buttons | Alleen noodzakelijk, Keuze opslaan, Alles toestaan | Only necessary, Save choice, Allow all |
| Reopen | Privacy-instellingen | Privacy settings |

One checkbox per category, with the plugin's label and description in the page's language.

## Rules and limits

- Shown only while a switched-on plugin declares a category; never in the editor's preview.
- The choice is kept in the visitor's browser only (localStorage `shade-consent`: the categories asked about,
  the ones allowed, and when). A new category asks again; a category that is gone is dropped. If storage is
  blocked, the choice holds for the current page.
- Nothing is sent to the CMS and no cookie is set. So there is no proof of consent on the server, by design
  (decision 0027): what the banner guards loads in the visitor's own browser. Consent given in a form is stored
  with the submission (the form's consent setting, see [Forms](forms.md)).

## For developers

- A plugin declares its categories in the manifest:
  `consent: { categories: [{ key, label: { nl, en }, description: { nl, en } }] }`. The loader refuses
  categories without both languages, with a key that isn't lowercase, or declared twice.
- Its site script checks `window.shadeConsent?.has('<plugin>.<key>')` and listens for `shade:consent` on
  `document` (`event.detail.granted`) before loading anything.
- Core: `shade/features/consent/` with `shared/consent.ts` (schemas, `siteText`),
  `server/consent.ts` (`publicConsentCategories(locale)`, used by `getPublicSite` as `site.consent`),
  `site/ConsentBanner.astro` and `site/consent-store.ts` (the stored choice). The layout
  (`apps/site/src/layouts/Base.astro`) renders the banner.

## Tests

- `shade/features/consent/site/consent-store.test.ts`: a choice is kept; a new category asks again; broken data
  is ignored; grants for categories that are gone are dropped.
- `shade/platform/plugins/loader.test.ts`: invalid and duplicate categories are refused; the site gets the
  categories of plugins that are on, in the page's language, and none when the plugin is off.
- `e2e/site-tests/site.spec.ts`, "consent banner: …": the banner asks with nothing ticked; saving a choice sends
  `shade:consent` and stores it in the browser only; the next page does not ask again and `shadeConsent.has` is
  true; *Privacy-instellingen* reopens it with the choice; *Alleen noodzakelijk* takes it back; English on
  English pages. The category comes from `shade/plugins/test-consent`, a plugin for the tests that the CMS loads
  only with `SHADE_TEST_PLUGINS=true` (see [plugins.md](../plugins.md#consent)). The other site tests start with a
  choice already made, so the banner covers nothing they click.
- `e2e/site-tests/a11y.spec.ts`: every page is checked with axe while the banner is open.

## Open points

None known.
