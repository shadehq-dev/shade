# 0024 — A host for client code

**Status: Accepted** (4 November 2026), **to be built**. Written from Dimitri's description of 3 November 2026; he
answered its questions the same day (points 2, 3, 6 and 7) and chose its name on 4 November 2026.

*Amended* on 4 November 2026: the shade-host plan's step H2, SHADE's side, is built. `features/services` keeps each
service's declaration (`service.json`, mirroring shade-host's schema) in `services`; an admin registers it, approves it
on the Services screen (Dutch: Diensten) after signing in again with the password and two-factor or a passkey and
typing its name, and may revoke it (`services.read`, `services.manage`: admins only; audited `services.register`,
`services.approve`, `services.revoke`, with the `services` security alert). Approving gives the service a token of
kind `service` (point 5), shown once, limited to the actions it declared and audited as `service:<name>`; revoking
deletes it. Nothing runs a service yet: the adapter `host` (point 4) comes with step H3.

*Amended* on 4 November 2026: the shade-host plan's step H5 is built; the record stays "to be built" until step H6.
SHADE reaches the host through a port of its own, `ServiceHost` (`ctx.host`; the adapter `host` in
`apps/api/src/orchestrators/host.ts`), set when `SHADE_HOST_URL` and `SHADE_HOST_TOKEN` are (both or neither; without
them services are approved, never run or called). Approving registers the declaration with the host, as trusted (point
6: approved for exactly that digest), without starting it: an admin starts and stops it on the Services screen
(`services.manage`, audited `services.start` and `services.stop`), which shows the host's status; revoking takes it
off the host. Point 5's sanctioned call is the host's `POST /v1/services/:name/call`: only to a running service, on a
port it declared, at its container's address on its own network, a path only, a short list of headers, 1 MB of body,
10 seconds by default and 60 at most, redirects returned, 5 MB of answer, each call in the service's log. Core calls it
with `callService(ctx, name, request)`, and so do trusted plugins (the plugin SDK), only for the services their new
`services` capability names ([0008](0008-one-capabilities-declaration.md)). Point 8: a service that declares
`personalData` serves a port, and answers `POST /.well-known/shade/personal-data/find` (`{ records }`) and `…/erase`
(`{ deleted }`) for `{ email }` (`kept: person`) or `{ userIds }` (`kept: user`), called only by the host; core's
privacy source `services` asks every approved one ([0018](0018-privacy-and-the-european-market.md)), and deleting a
user account erases what `kept: user` services keep through a job (`services.erase-accounts`).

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
runs beside. It is what a company uses when it wants to own all of its software: SHADE and the code around it on
its own servers, with no outside platform to depend on.

## Decision (proposed)
1. **A separate, public repository** (Apache License 2.0, [0020](0020-releases-licence-and-names.md)), with its own
   image and releases. SHADE never needs it: an instance without it runs as today, and nothing in SHADE's core
   names it ([0001](0001-what-shade-is.md), no assumed host).
2. **What it runs: the client's services, beside one instance.**
   - A service is code in any language, as one or more containers with limits on CPU, memory, disk and processes.
     It has no inbound route unless it declares one.
   - One host serves one SHADE instance ([0002](0002-an-instance-anywhere-docker-runs.md): one client per instance),
     so one client's code never shares a host with another's.
   - It runs client code only. SHADE itself keeps running as today (Compose, Coolify or anything else 0002 allows);
     running SHADE too can be decided later.
3. **How code arrives: ready-made images.** A developer pushes an image to a registry and names it in the service's
   declaration; the host scans it and runs it. Building from a repository (a Dockerfile, buildpacks) can come later.
4. **SHADE is where people see and approve services.**
   - The host is one more orchestrator adapter behind 0002 point 9's port, beside `none`, `compose` and `coolify`.
   - A service declares what it needs in the same capabilities declaration as plugins
     ([0008](0008-one-capabilities-declaration.md)): hosts it calls, SHADE actions it uses, user data it keeps,
     ports.
   - An admin approves it in SHADE's admin, with the same consent, audit and alerts as a plugin. Its status, health
     and errors show on the Plugins page ([0010](0010-services-shade-gives-plugins.md) point 23).
5. **How it reaches SHADE.**
   - Each service gets a token of its own on the instance's API, limited to the actions it declared, and audited as
     that service.
   - It calls SHADE's versioned API ([0004](0004-the-code-and-the-api.md)). Clients for other languages are
     generated from the OpenAPI document.
   - SHADE reaches a service through a sanctioned call, never by plain address: `pluginFetch` refuses private
     addresses ([0010](0010-services-shade-gives-plugins.md)).
6. **Trust and isolation.** Services follow plugins' split ([0007](0007-trusted-and-untrusted-plugins.md)): a service
   signed by a key the operator trusts, or approved by an admin, is trusted; any other is untrusted. Every service runs
   in a container with dropped privileges, no Docker socket and a network of its own; an untrusted one also runs under
   gVisor, a stronger boundary between its code and the host, and gets fewer capabilities.
7. **Oversight.**
   - Outgoing calls go through an egress with the same rules as `pluginFetch`: declared hosts only, public
     addresses, redirects checked.
   - Images are scanned (Trivy) and, optionally, signed. Logs and metrics are kept for a set period.
   - Nothing reaches the Docker socket from a service. The host itself is the one component that holds it, and
     runs separately from SHADE's image.
8. **Personal data.** A service that keeps personal data declares it and answers find, export and erase over a
   sanctioned call ([0018](0018-privacy-and-the-european-market.md)); one that doesn't keeps nothing that must
   survive a restart ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)).

## Where plugins end and services begin
Sandboxed TypeScript plugins stay the way to extend SHADE itself in small steps: routes, hooks, admin pages, starter
components. Services are for code in other languages, long-running work and anything that needs its own ports. A
client's project may use both.

## Name
The repository and its image are `shade-host` (Dimitri, 4 November 2026); in running text, "the host".

## Rejected alternatives (so far)
- **Plugins in other languages inside SHADE's process or sandbox:** one runtime for every language is out of reach,
  and the sandbox's guarantees are `workerd`'s.
- **Only Coolify, through the `coolify` adapter:** it runs containers but gives SHADE's admins no consent, no
  audit and no scoped API token per service. With Coolify's scoped tokens the adapter stays possible, so instances on
  Coolify keep working without the host.

## Threat model (to complete when it is built)
| Threat | Mitigation |
| --- | --- |
| A service calling SHADE beyond what it declared | A token per service, limited to its declared actions, audited |
| A service reaching the host or other services | No Docker socket in services; a network per service; egress through a proxy |
| A service leaking data to an outside host | Declared hosts only, through the egress, public addresses only |
| A compromised host | It holds no SHADE secrets beyond each service's own token; SHADE can revoke them all at once |

## Consequences
- 0002 point 9 gains a fourth adapter; it is amended in the pull request that builds the adapter.
- The choice of 27 October 2026 against a `shade-host` is superseded.
- SHADE's OpenAPI document becomes the contract for other languages, so its stability matters more.
