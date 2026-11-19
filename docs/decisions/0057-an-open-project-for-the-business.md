# 0057 — An open project for the business: free to host, a name with no claim, help from the project

**Status: Accepted** (19 November 2026). Wording and repositories only; no code changes. Amends
[0001](0001-what-shade-is.md) (points 1, 7, 8 and 9), [0002](0002-an-instance-anywhere-docker-runs.md) (point 2),
[0007](0007-trusted-and-untrusted-plugins.md) (who holds keys), [0019](0019-errors-alerts-and-security-testing.md)
(point 10) and [0020](0020-releases-licence-and-names.md) (point 3). Written in the short shape (index, "How records
change"). Changes: [history](history/0057.md).

## Context
SHADE was described as the base RG Digital builds client systems on: "it runs underneath client systems", RG Digital
hosting its clients on Coolify, three official plugins kept private as signed packages, and a trademark policy with
lists of what others may and may not say. That framing made SHADE look like an agency's in-house product.

On 19 November 2026 Dimitri set SHADE's position apart from RG Digital's, after Coolify's approach: SHADE is an open
project of its own, written for the small business that runs on it. Anyone may host it. The name carries a request,
not a claim. Help comes from the project. RG Digital built it and is one possible provider among others.

## What it decides
1. **SHADE is a project in its own right.** It is open source under Apache-2.0. It is not RG Digital's in-house
   product, and it does not exist only to serve RG Digital's clients. "Free" means the licence (free to use, change and
   build on), not a promise about price.
2. **SHADE is for the business itself.** The primary user is the small business that runs on SHADE, not a developer or
   an agency. The docs, the site and onboarding speak to that business first; developer and operator pages follow.
   The vision: a free, open-source base that small European businesses run their own systems on, which they own
   outright and are never locked into.
3. **Anyone may host and run SHADE**, commercially too, with no licence fee, no licence key and no permission.
   Managed hosting of SHADE by others is fine, the way WordPress hosting works. Every licence, policy and term around
   SHADE matches this.
4. **No paywalled features, ever.** Every official plugin is free and public under Apache-2.0.
   - 4.1. Appointments, commerce, analytics and error forwarding go public at the first release. The planned plugins
     (payments, forms, editorial, import) are public from the start.
   - 4.2. Another host installs and runs them without anything only RG Digital holds. Signing stays as 0007 decides:
     the public key that signs the official packages is published in the docs, and any operator may build a plugin
     from its source and sign it with a key of their own, or approve the package.
5. **The name and the logo: made by RG Digital, with no trademark claim.** RG Digital made the name SHADE and its
   logo, and the `NOTICE` attribution stays. There is no plan to register SHADE as a trademark: no ® or ™, and nothing
   is worded as if the name were a registered or enforceable trademark. The brand files say RG Digital made them, with
   no usage rules. The KvK trade name is a fact about the company and is not a trademark.
6. **`TRADEMARKS.md` is a short, plain note.** It says SHADE is Apache-2.0 and free for any purpose, and that RG
   Digital made the name and the logo. It ends with one request, framed as a request and not a rule: "The licence
   allows it, but please don't rebrand SHADE and sell it as your own product." It has no list of allowed uses, no
   permission form, no enforcement language and no partner scheme.
7. **RG Digital is one possible provider, not the gatekeeper.** It gets no special rights: no exclusive features, no
   closed part only RG Digital can run, and no "official host". RG Digital is the home for Dimitri's own projects
   (SHADE among them); its client work and business plans are kept outside SHADE's repositories.
8. **Managed hosting is mentioned, never pitched.** SHADE's own pages may say that managed hosting exists, from RG
   Digital or others. They advertise no offer, publish no price and promise nothing. A single "interested in managed
   hosting? get in touch" line needs Dimitri's approval first.
9. **Help comes from the project.** Questions go to GitHub Discussions on the `shade` repository; chat to Discord;
   announcements and release news to Mastodon on an EU instance. Until each account exists, pages carry a marked
   placeholder, never an invented address. Neither RG Digital nor a third party is SHADE's support channel. Security
   reports are not support: they go privately through GitHub's private reporting or to security@shadehq.dev.
10. **AI use is stated openly.** SHADE's code is mostly written with Claude Code; Dimitri reviews every pull request;
    security scans run, and an external penetration test comes before the first release (0019 point 10).
    - 10.1. The hard line: no customer data, production data, instance data, backups or secrets ever go into an AI
      tool.
    - 10.2. `AI_USE.md` in the `shade` repository says this, linked from the README and the docs.
11. **Shade Desk is a developer tool** for people building on SHADE. It belongs in the docs' developer section and
    stays out of what the business reads.
12. **"Our approach".** A short docs page, with a matching section on the site, says points 3, 4, 8, 9 and 6's
    request in plain words: free and open source, no paywalls, host it yourself or have someone host it, help through
    the project.
13. **What does not change.** SHADE's technical design (one instance per business, the Dutch and EU features, the
    plugin system, the roadmap), the Apache-2.0 licence, the DCO sign-off and the wording rule of 0001 point 9.

## Rejected alternatives
- **Keep the trademark policy with its lists** (what you may say, "SHADE Cloud" forbidden, permission by email). It
  reads as a claim no one intends to enforce, and asks people to ask RG Digital, which point 7 rules out.
- **Keep three official plugins private as signed packages.** A host other than RG Digital could not run a full
  SHADE, which makes RG Digital the gatekeeper and puts features behind a door.
- **Register the name.** Costs and enforcement that a free project does not need; the request in `TRADEMARKS.md`
  is enough.
- **Name RG Digital as SHADE's support.** Help would depend on one company, the lock-in point 2 rules out.
- **Codeberg as SHADE's home.** Its terms do not allow projects mostly written with AI tools (point 10).
- **Advertise managed hosting now.** There is no company form to carry the liability yet; promising it would be a
  promise SHADE cannot keep.

## Threat model
| Threat | Answer | Test |
| --- | --- | --- |
| A package ships under another licence, or without `LICENSE` and `NOTICE` | The release script refuses it | `test/scripts/release-packages.test.ts`: "finds every package Apache-2.0 under the repository's LICENSE and NOTICE, and refuses another field or file" |
| Core comes to depend on one plugin, so it stops being optional | The plugin names rule ([0007](0007-trusted-and-untrusted-plugins.md)) | `test/scripts/plugin-names.test.ts`: "finds no plugin’s name in core’s other files" |
| An instance trusts RG Digital's key without its operator choosing it | No key is trusted by default; the operator sets `SHADE_TRUSTED_PLUGIN_KEYS` | To be built (the default is empty in `apps/api/src/config.ts`; no test pins it) |
| Old framing returns in docs or site copy (private plugins, trademark lists, hosting offers) | This record, the wording rule, review of each docs PR | To be built (no check; review only) |

## Revisit when
- Managed hosting starts (RG Digital's, through a BV, or another provider's): check points 7 and 8.
- SHADE gets a legal entity of its own: the `NOTICE`, the copyright holder and point 5.
- The community accounts exist: the placeholders of point 9 are replaced and this line goes.
- Someone rebrands SHADE and sells it as their own: whether a request is still enough.
