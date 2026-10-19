# 0073 — Public from the start, with AGPL-3.0 as the future licence

**Status: Accepted** (19 October 2026). Dimitri decided on 19 October 2026 ("go ahead with all three, shade and docs
public"): `shade` and `shade-docs` go public; core moves to the Business Source License 1.1 with AGPL-3.0-or-later
after two years; the SDK and the framework packages keep FSL-1.1-ALv2. No lawyer step blocks it. Amends
[0023](0023-licence-and-ownership.md). Not legal advice.

**Since then** (19 October 2026): Dimitri chose to make `shade` and `shade-docs` public at the first stable release,
not now. Everything for it is ready (licences, `SECURITY.md`, `CONTRIBUTING.md`, READMEs, the secret scan, the internal
pages moved to a private repository); on that day he switches them to public and turns on private vulnerability reporting
and Dependabot alerts. Until then the repositories stay private, and CI still needs GitHub's billing fixed.

## Context
- 0023 licensed all of SHADE under the Functional Source License with Apache-2.0 as the future licence
  (FSL-1.1-ALv2), and planned to make the code public later.
- Dimitri chose to go public now. With public repositories, GitHub's runners, npm and GitHub's container registry are
  free, so releases need no server of RG Digital's own (0046), and the GitHub billing that blocks CI stops mattering
  for public repositories.
- Directus, the closest comparable product, moved on 19 October 2026 from the Business Source License (free under
  $5M in total finances) to its own licence: every use is free except a competing one, and each version becomes
  GPL-3.0 after four years. Dimitri chose the same model for SHADE, with two differences: AGPL-3.0 instead of GPL-3.0,
  and two years instead of four.
- The first draft of this record kept the FSL and swapped its future licence for the AGPL. The FSL's own site rules
  that out: asked whether the FSL can be used with a different change licence, it answers "No", and points to the
  Business Source License, which "allows for any change license" (fsl.software). The BSL is MariaDB's published
  template: fixed text, with only a parameters block filled in per project. So core uses the BSL, unchanged, instead
  of a home-made variant of the FSL.
- A threshold licence (free under a revenue limit, larger organisations pay), Directus's old model, was set aside: it
  needs a company that sells and enforces licences, which SHADE doesn't have, and it gets in the way of larger clients
  hiring RG Digital.

## Decision
1. **`shade` and `shade-docs` are public.** The other repositories, `shade-site`, the official plugins
   (`shade-plugin-appointments`, `shade-plugin-commerce`, `shade-plugin-analytics`) and `shade-workspace`, stay
   private for now. RG Digital's internal operations documents (servers, hosting, clients) move out of the public
   repositories into a private one. Before a repository goes public, its whole history is scanned for secrets (`shade`
   on 19 October 2026 with gitleaks: no real secrets; the four findings are test fixtures, allow-listed in
   `.gitleaks.toml`).
2. **Core is licensed under the Business Source License 1.1** (`BUSL-1.1`): core (`@shadecms/shade`), the apps
   (`apps/api`, `apps/admin`), the browser tests (`e2e/`) and everything else in the repository outside the SDK and
   the framework packages. `LICENSE.md` at the root is the BSL's text as MariaDB publishes it
   (https://mariadb.com/bsl11/), unchanged except its parameters block; its four covenants are numbered as in SPDX's
   `BUSL-1.1` text, where the page's layout runs three of them together. The parameters:
   - **Licensor:** RG Digital.
   - **Licensed Work:** SHADE. The Licensed Work is (c) 2026 RG Digital.
   - **Additional Use Grant:** "You may make production use of the Licensed Work, provided such use does not include
     offering the Licensed Work to third parties on a hosted or embedded basis which is competitive with RG
     Digital's paid offering of the Licensed Work. Running or hosting the Licensed Work for yourself, or for a client
     as part of professional services you provide to that client, is not such an offering."
   - **Change Date:** Two years from the date the Licensed Work is published.
   - **Change License:** GNU Affero General Public License v3.0 or later (AGPL-3.0-or-later).
3. **Where the grant's wording comes from.** Its first sentence is HashiCorp's 2023 grant for its BSL products (the
   `LICENSE` of Terraform 1.6.0 and Vault 1.15.0: "You may make production use of the Licensed Work, provided such use
   does not include offering the Licensed Work to third parties on a hosted or embedded basis which is competitive
   with HashiCorp's products"), with "HashiCorp's products" narrowed to RG Digital's paid offering of SHADE. Its
   second sentence names what must stay allowed, as HashiCorp's later grant does for internal use ("Hosting or using
   the Licensed Work(s) for internal purposes within an organization is not considered a competitive offering") and
   as the FSL does for "professional services that you provide to a licensee": a client running their own instance,
   and a developer or agency running and hosting it for a client. What it refuses: offering SHADE to others as a
   product or service that competes with RG Digital's (a SHADE hosting platform, a CMS service built on it).
4. **The Change Date, per version.** The wording is HashiCorp's ("Four years from the date the Licensed Work is
   published"), with two years. The BSL "applies separately for each version of the Licensed Work and the Change Date
   may vary for each version", so each version converts two years after that version is published; later versions
   keep the BSL until their own two years have passed. The BSL's own limit (the fourth anniversary) never comes into
   play.
5. **The Change License meets the BSL's covenant.** The BSL requires a change licence that is the GPL 2.0 or later, or
   "compatible with GPL Version 2.0 or a later version", meaning its code "can be included in a program with software
   provided under GPL Version 2.0 or a later version". The AGPL-3.0's section 13 and the GPL-3.0's section 13 each
   expressly permit combining a work under one with a work under the other into a single combined work; the GPL-3.0
   is a later version of the GPL 2.0. So AGPL-3.0-or-later code can be included in a program with GPL-3.0 code, and
   the covenant is met.
6. **Why AGPL and not GPL:** SHADE is a server used over the network. Under the GPL, someone running a changed version
   of an opened release as a hosted service never has to share their changes; under the AGPL they must. While a
   version is under the BSL, competing use is refused anyway; the AGPL keeps a similar balance after it opens.
7. **What plugins and sites build on stays permissive.** The plugin SDK (`shade/plugin-sdk`) and the framework
   packages (everything under `packages/`: `client`, `astro`, `next`, `nuxt`, `sveltekit`, `render`, `tree`,
   `expressions`, `styles`, `interactions`, `a11y`) keep **FSL-1.1-ALv2**, unchanged, with Apache-2.0 as their future
   licence two years after each version. Each has its own `LICENSE.md` with that text, and each package published
   carries its own. Clients' plugins and sites are their own code under their own licence (0023, point 6) and never
   fall under the AGPL by building on SHADE. 0023 point 5 (they may move to Apache-2.0 outright once they carry no
   core code) stands.
8. **The name and the logo** stay RG Digital's trademark (0023, point 7); the BSL grants no trademark rights either.
9. **No outside code contributions for now.** Issues are welcome; pull requests from outside are closed with a note
   that SHADE doesn't accept outside code yet. That holds until a contributor agreement exists, which lets RG Digital
   keep choosing the licence of later versions (0023's consequence).
10. **Business documents are not part of this record.** The client contract, the general terms and a data processing
    agreement are RG Digital's business documents; they state the instance's licence and that the client's plugins
    and sites are theirs, and are written and kept outside SHADE's repositories.

## Earlier decisions and what changes
- **0023**, points 1 and 4: core (and the apps) are BUSL-1.1 with AGPL-3.0-or-later after two years, not
  FSL-1.1-ALv2; the SDK and the framework packages keep FSL-1.1-ALv2. Point 8's "official plugins: FSL like core"
  waits for those repositories to go public. Its consequence "making the repository public later" is now: public.
- **0046** (release infrastructure, proposed): with public repositories, the packages go to npm under `@shadecms`, the
  images to GitHub's container registry, and CI to GitHub's runners; RG Digital's own registry server and runner are
  no longer needed for releases. 0046 is rewritten for that in its own change.
- **0071** (security testing, proposed): public repositories get GitHub's private vulnerability reporting and
  Dependabot.

## Consequences
- `LICENSE.md` at the root is the BSL; `shade/plugin-sdk/LICENSE.md` and `packages/*/LICENSE.md` the FSL-1.1-ALv2
  text, identical to the one the root had. `package.json` `license`: `BUSL-1.1` for the root, `@shadecms/shade`, the
  apps and `@shadecms/e2e`; `FSL-1.1-ALv2` for the SDK and every package under `packages/`. `apps/admin/LICENSE` (the
  MIT notice of the Nuxt UI dashboard template) stays.
- `pnpm release:packages` packs each package's own `LICENSE.md` (core, which has none, gets the root's), refuses a
  package with no `license`, and checks every package's field and licence file, and the packed tarballs, against the
  split; `scripts/release-packages.test.ts` holds it to that, also on the dry run of SHADE's own packages.
- Files the release script copies into a package (the repository scripts the SDK's test database uses) go out under
  that package's licence.
- The published SDK depends on `@shadecms/shade` and reaches core's code through it (0057). A plugin uses that code at
  run time but stays the plugin author's own work: it is written against the SDK's interface, which is FSL with an
  Apache-2.0 future.
- Releases already published under FSL-1.1-ALv2 (none yet) would keep it.
- Security fixes are visible to everyone the moment they land: they must reach clients quickly (0017's waves).
- SHADE's docs, roadmap and decisions are public: no client names, addresses or internal servers in them.
- A licence page in the docs (shade-docs: content/1.getting-started/4.licence.md) explains the split in plain
  language; it is a summary, not the licence.

## Revisit when
- SHADE gets its own legal entity (then the licensor and the copyright notice change).
- Someone needs a use the grant refuses: a separate commercial licence for them, not a change to SHADE's.
- Outside contributions are wanted: the contributor agreement first.
- The other repositories go public: their licences are decided then (the official plugins, the site).
