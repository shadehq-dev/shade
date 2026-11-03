# 0024 — A host for client code

**Status: Proposed** (3 November 2026). A draft written from Dimitri's description of the same day. The open questions
at the end need his answers before it is accepted.

## Context
A client's software today is SHADE, the plugins it needs and one plugin of its own
([0001](0001-what-shade-is.md)). Plugins are TypeScript, run in SHADE's process (trusted) or in the `workerd` sandbox
(untrusted; [0007](0007-trusted-and-untrusted-plugins.md)). Some client work fits neither:
- code in another language (a Python model, a Go service, a PHP application the client already has);
- long-running services with their own ports and dependencies (a headless browser, a search engine);
- work a developer wants to write and deploy without learning SHADE's plugin format.

[0002](0002-an-instance-anywhere-docker-runs.md) point 9 plans side containers for this: a plugin declares a container, an
operator approves it, and an orchestrator adapter (`none`, `compose`, `coolify`) runs it. On 27 October 2026 Dimitri
kept that plan and turned down a separate host with the Docker socket. Coolify is how RG Digital hosts instances
today. Since November 2026 it can limit a team member or an API token to selected projects, environments or
resources, at the levels read, read sensitive, deploy, write, delete and root, where each level includes the ones
below it.

Dimitri asked on 3 November 2026 for a public project of its own: like a host such as Coolify, but aimed at running
the code people need in the language they prefer, with oversight, and tied into the API of the SHADE instance it
runs beside.

## Decision (proposed)
1. **A separate, public repository** (Apache License 2.0, [0020](0020-releases-licence-and-names.md)), with its own
   image and releases. SHADE never needs it: an instance without it runs as today, and nothing in SHADE's core
   names it ([0001](0001-what-shade-is.md), no assumed host).
2. **What it runs: services.** A service is code in any language that has a Dockerfile or a build the host
   recognises. It runs as one or more containers with limits on CPU, memory, disk and processes. A service has no
   inbound route unless it declares one.
3. **SHADE is where people see and approve services.**
   - The host is one more orchestrator adapter behind 0002 point 9's port, beside `none`, `compose` and `coolify`.
   - A service declares what it needs in the same capabilities declaration as plugins
     ([0008](0008-one-capabilities-declaration.md)): hosts it calls, SHADE actions it uses, user data it keeps,
     ports.
   - An admin approves it in SHADE's admin, with the same consent, audit and alerts as a plugin. Its status, health
     and errors show on the Plugins page ([0010](0010-services-shade-gives-plugins.md) point 23).
4. **How it reaches SHADE.**
   - Each service gets a token of its own on the instance's API, limited to the actions it declared, and audited as
     that service.
   - It calls SHADE's versioned API ([0004](0004-the-code-and-the-api.md)). Clients for other languages are
     generated from the OpenAPI document.
   - SHADE reaches a service through a sanctioned call, never by plain address: `pluginFetch` refuses private
     addresses ([0010](0010-services-shade-gives-plugins.md)).
5. **Oversight.**
   - Outgoing calls go through an egress with the same rules as `pluginFetch`: declared hosts only, public
     addresses, redirects checked.
   - Images are scanned (Trivy) and, optionally, signed. Logs and metrics are kept for a set period.
   - Nothing reaches the Docker socket from a service. The host itself is the one component that holds it, and
     runs separately from SHADE's image.
6. **Personal data.** A service that keeps personal data declares it and answers find, export and erase over a
   sanctioned call ([0018](0018-privacy-and-the-european-market.md)); one that doesn't keeps nothing that must
   survive a restart ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)).

## Open questions
1. **Name.** A name that follows the wording rule (0001, 0020).
2. **Scope of a host.** One host per client instance (as 0002 point 13: one client per instance), or one host for
   many instances with each client walled off?
3. **Does it also run SHADE itself?** That is, does it replace Coolify for RG Digital's instances (images, domains,
   backups, waves of updates), or only run client services beside an instance that Coolify runs?
4. **Builds.** Only ready-made images, or also building from a repository (Dockerfile, buildpacks)?
5. **Isolation.** Plain containers with limits, or a stronger boundary (gVisor, Kata, rootless) for code nobody
   reviewed?
6. **Trust.** Do services follow plugins' trusted and untrusted split (0007), so that an unsigned service gets the
   stronger isolation and fewer capabilities?
7. **Relation to untrusted plugins.** Do sandboxed TypeScript plugins stay the default for small extensions, with
   services for the rest?

## Rejected alternatives (so far)
- **Plugins in other languages inside SHADE's process or sandbox:** one runtime for every language is out of reach,
  and the sandbox's guarantees are `workerd`'s.
- **Only Coolify, through the `coolify` adapter:** it runs containers but gives SHADE's admins no consent, no
  audit and no scoped API token per service. With Coolify's scoped tokens the adapter stays possible, so instances on
  Coolify keep working without the host.

## Threat model (to complete when accepted)
| Threat | Mitigation |
| --- | --- |
| A service calling SHADE beyond what it declared | A token per service, limited to its declared actions, audited |
| A service reaching the host or other services | No Docker socket in services; a network per service; egress through a proxy |
| A service leaking data to an outside host | Declared hosts only, through the egress, public addresses only |
| A compromised host | It holds no SHADE secrets beyond each service's own token; SHADE can revoke them all at once |

## Consequences
- 0002 point 9 gains a fourth adapter; it is amended in the pull request that builds the adapter.
- The memory of 27 October 2026 ("no shade-host") is superseded once this is accepted.
- SHADE's OpenAPI document becomes the contract for other languages, so its stability matters more.
