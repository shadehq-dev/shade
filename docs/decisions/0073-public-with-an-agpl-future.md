# 0073 — Public from the start, with AGPL-3.0 as the future licence

**Status: Proposed** (October 2026). Recorded with Dimitri on 19 October 2026: SHADE's repositories go public, and each
version of core converts to AGPL-3.0 two years after it is published. Accepted once a lawyer has checked the licence
text below; until then 0023 holds. Not legal advice.

## Context
- 0023 licensed SHADE under the Functional Source License with Apache-2.0 as the future licence (FSL-1.1-ALv2), and
  planned to make the code public later.
- Dimitri chose to go public from the start. With public repositories, GitHub's runners, npm and GitHub's container
  registry are free, so releases need no server of RG Digital's own (0046), and the GitHub billing that blocks CI
  stops mattering for public repositories.
- Directus, the closest comparable product, moved on 19 October 2026 from the Business Source License (free under
  $5M in total finances) to Monospace's own licence (MSCL-1.0-GPL): every use is free except a competing one, and each
  version becomes GPL-3.0 after four years. That is the FSL's model with a copyleft future licence. Dimitri chose the
  same model for SHADE, with two differences (below): AGPL-3.0 instead of GPL-3.0, and two years instead of four.
- The MSCL's text is Monospace's and not offered for reuse; it follows the FSL's template section for section. The FSL
  template has two published variants (Apache-2.0 or MIT as the future licence) and no copyleft one.
- A threshold licence (free under a revenue limit, larger organisations pay), Directus's old model, was set aside: it
  needs a company that sells and enforces licences, which SHADE doesn't have, and it gets in the way of larger clients
  hiring RG Digital.

## Decision
1. **SHADE's repositories are public**: `shade`, `shade-docs`, `shade-site`, the official plugins and
   `shade-workspace`. Before each goes public, its whole history is scanned for secrets (done on 19 October 2026 with
   gitleaks: no real secrets; the four findings are test fixtures, allow-listed in `.gitleaks.toml`), and it has a
   `SECURITY.md` and a README stating SHADE's status.
2. **Core's licence stays the FSL 1.1, with AGPL-3.0 as its future licence**: the FSL's text unchanged except its
   title, abbreviation and *Grant of Future License*, which grants AGPL-3.0 instead of Apache-2.0, two years after
   each version is made available, as the FSL already does. Proposed abbreviation: `FSL-1.1-AGPLv3`. This covers
   core, the apps and the official plugins.
3. **Why AGPL and not GPL:** SHADE is a server used over the network. Under the GPL, someone running a changed version
   of an opened release as a hosted service never has to share their changes; under the AGPL they must. While a
   version is under the FSL, competing use is refused anyway; the AGPL keeps a similar balance after it opens.
4. **What plugins and sites build on stays permissive.** The plugin SDK, the framework packages (`@shadecms/client`,
   `astro`, `next`, `nuxt`, `sveltekit`, `render`, `tree`, `expressions`, `styles`, `interactions`, `a11y`) and the
   plugin template keep **FSL-1.1-ALv2** (Apache-2.0 as their future licence), so clients' own plugins and sites are
   never pulled under the AGPL by building on SHADE. 0023 point 5 (they may move to Apache-2.0 outright once they
   carry no core code) stands.
5. **Unchanged from 0023:** what the FSL allows and refuses (points 2 and 3), what a client owns (point 6), the name as
   RG Digital's trademark (point 7), official plugins (point 8).
6. **Outside contributions** now become possible, so a contributor agreement comes first (0023's consequence): it lets
   RG Digital keep choosing the licence of later versions. Until one exists, pull requests from outside are not
   accepted.

## Earlier decisions and what changes
Once this is accepted:
- **0023**, points 1 and 4: core's future licence is AGPL-3.0, not Apache-2.0; the SDK and framework packages keep
  Apache-2.0 as theirs. Its consequence "making the repository public later" is now: public from the start.
- **0046** (release infrastructure, proposed): with public repositories, the packages go to npm under `@shadecms`, the
  images to GitHub's container registry, and CI to GitHub's runners; RG Digital's own registry server and runner are
  no longer needed for releases. 0046 is rewritten in its own change.
- **0071** (security testing, proposed): public repositories get GitHub's private vulnerability reporting and
  Dependabot; `SECURITY.md` is point 1 here.

## Consequences
- `LICENSE.md` in core, the apps and the official plugins becomes the FSL with the AGPL-3.0 future licence; the SDK's
  and framework packages' `LICENSE.md` and `package.json` `license` stay `FSL-1.1-ALv2`. A test checks each package's
  licence field against this split.
- Releases already published under FSL-1.1-ALv2 (none yet) would keep it.
- Security fixes are visible to everyone the moment they land: they must reach clients quickly (0017's waves).
- SHADE's docs, roadmap and decisions are public too: no client names, addresses or internal servers in them.
- The client contract states the licence of the instance (FSL-1.1-AGPLv3) and that the client's own plugins and sites
  are theirs.

## For the lawyer
- The changed *Grant of Future License* (AGPL-3.0, two years after each version is made available) on the FSL 1.1
  template, and its title and abbreviation.
- The licensor's legal name ("RG Digital") and the copyright notice.
- That the split (core under the AGPL future licence, the SDK and framework packages under Apache-2.0) keeps clients'
  plugins and sites free of the AGPL, also after core's versions convert. Since 0057, the published SDK depends on
  `@shadecms/shade` and reaches core's code through it, so a plugin uses core's code at run time. If that would make a
  plugin a work based on core under the AGPL, core's future licence gets an exception for plugins and sites that use
  SHADE only through the SDK and the framework packages (as GPL projects add linking exceptions).
- A contributor agreement for outside contributions.

## Revisit when
- SHADE gets its own legal entity (then the licensor and the copyright notice change).
- Someone needs a use the FSL refuses: a separate commercial licence for them, not a change to SHADE's.
