# 0023 — Licence and ownership of SHADE's code

**Status: Proposed.** Dimitri decides; this lays out the options. It is not legal advice: a lawyer should check
the final licence text and the client contract.

## Update (October 2026): after 0043 and 0044
Two things change the picture below, if [0043](0043-headless-core-hosted.md) and
[0044](0044-installed-plugins.md) are accepted:
- RG Digital **hosts** the instances, and SHADE need not be open source for that. Option 4 (source-available) or a
  licence granted per client become as reasonable as Apache-2.0: what matters is that the client may keep running and
  changing their instance, and hand it to another developer, if they leave.
- Clients **do get code of their own**: the plugins made for them. Those are the client's, with their source (the
  table's "Work made for one client" row). The licence must also let them run those plugins on SHADE without RG
  Digital, which 0044 makes possible with their own signing key.

So the choice is between: Apache-2.0 (simplest, anyone may reuse SHADE), FSL (clients and their developers may use
and change it, competitors may not sell it, and each version opens up after two years), or a perpetual licence in the
client contract (most control, but every handover depends on its text). Dimitri decides; a lawyer checks the text.

## Context
- Clients own their instance outright: no licence keys, no external services, and any competent developer must
  be able to take it over (CLAUDE.md, 0005).
- At the same time every client runs the same code, updated from one registry (0017), and RG Digital keeps
  building it. So a client can't own *the code*. What a client gets is the right to use it for ever, change it
  and hand it to someone else.
- The repository has no licence yet, which legally means "all rights reserved". That contradicts the promise
  that another developer may take over.
- The dependencies don't rule anything out. The production packages are almost all MIT, Apache-2.0, ISC or BSD.
  The exceptions are sharp's libvips (LGPL-3.0, used as a separate library, which is fine) and lightningcss
  (MPL-2.0, which only applies per file).

## Who owns what (the same under every option)
| What | Owner |
|---|---|
| SHADE's code (`shade/`, `apps/`, the image) | RG Digital, under the licence chosen below |
| The name "SHADE" and its logo | RG Digital (trademark, not licensed with the code) |
| A client's content, media, users and database | The client |
| Work made for one client (theme, client CSS, client-only plugins) | The client, as their contract says |
| The client's server and Coolify | The client |

## Options for the code
1. **Apache-2.0 (recommended).**
   - Like MIT, anyone may use, change and redistribute the code, so a client or their next developer is never stuck.
   - It also grants the right to any patents, and excludes the trademark, so a fork can't call itself SHADE.
   - It's widely known, so any developer who takes over an instance understands it.
   - Downside: a competitor may also take it and sell it under another name.
2. **MIT.** The same freedom in the fewest words, without the patent grant or the explicit trademark clause.
3. **EUPL-1.2.**
   - The EU's own licence: valid in all EU languages including Dutch, which fits 0019.
   - It is copyleft: whoever changes SHADE and offers it to others, including as a hosted service, must share
     those changes under the EUPL.
   - It keeps competitors' improvements open, but makes clients' custom code harder to keep private when it is
     built into SHADE itself.
4. **Source-available (FSL or BUSL).**
   - Clients and their developers may use and change the code, but not offer it as a competing product.
   - Each version turns into Apache-2.0 or MIT after two to four years.
   - It protects the business best, but it isn't open source, fewer developers know it, and the restriction has
     to be explained in every handover.
5. **Our own licence per client contract.** The most control, but every handover depends on how that text
   reads, which goes against "any competent developer can take over". Not recommended.

## Proposal
- Apache-2.0 for the code, copyright "RG Digital", in a `LICENSE` file at the root and `"license"` in the
  package.json files.
- "SHADE" stays RG Digital's trademark (a short `TRADEMARKS.md`).
- The client contract states the ownership table above.

If protecting against competitors matters more than simplicity, take the FSL instead (option 4).

## Once decided
- Add `LICENSE` (and `TRADEMARKS.md` if needed) and set `license` in each `package.json`.
- Mark this decision Accepted and tick the roadmap.
