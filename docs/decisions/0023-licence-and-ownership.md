# 0023 — Licence and ownership of SHADE's code

**Status: Accepted, amended by [0073](0073-public-with-an-agpl-future.md)** (October 2026). Dimitri chose the FSL. Not legal advice: a lawyer checks the licence notice, the
licensor's legal name and the client contract before the first client signs.

**Amended by** [0073](0073-public-with-an-agpl-future.md) (points 1 and 4: core and the apps are under the Business Source License 1.1, each version AGPL-3.0-or-later two years after it is published; the SDK and the framework packages keep FSL-1.1-ALv2, each with its own `LICENSE.md`; `shade` and `shade-docs` are public).

## Context
- SHADE is hosted by RG Digital, one instance per client (0043), and every plugin is installed (0044). Clients get
  code of their own (the plugins made for them), and a client must always be able to leave and keep running and
  changing their instance with another developer (0043, point 6).
- Dimitri does not want others to offer SHADE as a hosted product or service. Whoever runs an instance is RG Digital
  or the client themselves. The code should become public later, for trust.
- The repository had no licence, which legally means "all rights reserved": that contradicted the promise that another
  developer may take over.
- All of SHADE's code was written for RG Digital, with no outside contributors, so RG Digital may license it as it
  chooses and change the licence of any later version.
- The SDK (`shade/plugin-sdk/`) and the framework packages (`packages/`) are not separate code: they import core's own
  files (`shade/sdk`, `blocks`, `schema`, parts of `platform`) and would carry them when published.

## Options considered
| Licence | Clients, and developers working for them | Others hosting it as a service | Opens up later |
| --- | --- | --- | --- |
| Apache-2.0 or MIT | Allowed | Allowed | Is open source |
| AGPL-3.0 | Allowed | Allowed, sharing their changes | Is open source |
| Elastic License 2.0 | Own use only; "hosted or managed service" for others is refused, which arguably catches a developer hosting an instance for a client | Refused | Never |
| BUSL | As its additional use grant says (written per project) | As written | After up to four years |
| PolyForm Shield | Any use except competing with the licensor | Refused | Never |
| **FSL-1.1-ALv2** | Any use except competing; professional services for someone using it are named as allowed | Refused | Each release becomes Apache-2.0 two years after it is published |

## Decision
1. **SHADE is licensed under the Functional Source License 1.1 with Apache-2.0 as its future licence (FSL-1.1-ALv2):
   core, the apps, the official plugins, the SDK and the framework packages**, with `Copyright 2026 RG Digital`. The
   licence text is `LICENSE.md` at the root; every `package.json` says `"license": "FSL-1.1-ALv2"`.
2. **What it allows, without asking RG Digital:** any use other than a competing one. A client runs their instance
   themselves; a developer they hire runs and changes it for them; anyone uses it to learn or for research; anyone
   builds plugins and sites on the SDK and the framework packages.
3. **What it refuses:** offering SHADE, or something built from it, to others as a product or service that competes
   with SHADE. That needs RG Digital's permission.
4. **Each release opens up:** two years after a version is published, that version is also available under
   Apache-2.0. Later versions keep the FSL until their own two years have passed.
5. **The SDK and the framework packages may move to Apache-2.0** once they no longer carry core code: the SDK becomes
   standalone in roadmap step 15.2 (core's modules come from the instance at run time), the framework packages when
   they are published. That is a licence for those later versions, decided then; until then they stay FSL, which
   already allows building on them.
6. **What a client owns:** their content, media, users and database; the plugins and sites made for them, which are
   their own code and carry their own licence (the plugin template adds none); their server and Coolify app where
   they host it themselves. RG Digital owns SHADE's code (under the licence above), the official plugins and the name.
7. **The name "SHADE" and its logo are RG Digital's trademark**, not licensed with the code: a fork may not call itself
   SHADE.
8. **Official plugins:** FSL like core by default; whether one is included with hosting or sold, and at what price, is
   decided per plugin, as a business choice and not a licence question.

## Consequences
- `LICENSE.md` at the root, the `license` field in every `package.json`, and a short licence note in the README.
- `apps/admin/LICENSE` stays: the admin started from the Nuxt UI dashboard template, which is MIT-licensed, and its
  notice must be kept for what came from it.
- The client contract states point 6 and that the instance is licensed under the FSL.
- Outside contributions, if SHADE ever accepts them, need a contributor agreement first, so RG Digital can keep
  choosing the licence of later versions.
- Making the repository public later changes nothing in the licence.

## Revisit when
- A client or partner needs a use the FSL refuses (then a separate licence for them, not a change to SHADE's).
- The SDK and framework packages are standalone (point 5).
