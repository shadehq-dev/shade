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

*Amended* on 4 November 2026: step H6's build is done, before its rehearsal; the record stays "to be built" until the
rehearsal and the host's first release. Point 5: a running service now gets its token and reaches SHADE (Dimitri
chose: the host injects it).
- **The token travels with every start.** SHADE keeps only a token's hash, so it can hand the raw token over only when
  it makes one. Every **Start** issues a new token (owned by the approving admin, with exactly the declaration's uses)
  and sends it in the body of the host's start request; the host keeps it in its state (`$SHADE_HOST_DATA/state.json`,
  mode 0600, in a folder of mode 0700), so restarts of the service and of the host keep using it, never logs it and no
  route answers it. The container gets `SHADE_TOKEN` and `SHADE_API_URL` as environment variables, passed to `docker
  run` by name only, never on a command line. The old token is deleted once the host took the new one, in a second
  transaction, so the call to the host never runs inside one: a start the host refuses deletes the new token and leaves
  the old one working; a service revoked meanwhile keeps no token and is stopped. A start whose approving admin is no
  longer active is refused (`services.errors.tokenStopped`), as that token would not work.
- **The approval shows no token on an instance with a host**: nobody copies one by hand, and the host gets a new one
  at every start. Without a host the token is still shown once, for whoever runs the service elsewhere.
- **The egress lets a service reach its own instance's API.** The host's `SHADE_API_URL` (required) is the instance's
  address as the services reach it, on Coolify usually an internal plain-http one. Its origin is the one exception to
  the egress rules: a `CONNECT` to exactly that host and port, and plain-HTTP requests to exactly that origin through
  the proxy, are allowed even when the address is private or the port isn't 443. Everything else is refused as before.
- Follow-ups of step H5: the Services screen shows a service's last log lines and its use (the latest sample and the
  day's highest CPU and memory) through the port (`ServiceHost.logs`, `.metrics`; `GET /api/services/:name/logs` and
  `/metrics`, `services.read`); the plugin SDK's testing entry gains `fakeServiceHost`, so plugins test their
  `callService` calls; and erasing a person's data asks the services first, outside any transaction (a personal data
  source's `outsideDatabase`), before SHADE deletes anything of its own: a service that fails stops the erase there, and
  asking again erases the rest. The threat model below is completed for what is built.
- shade-host's `examples/echo-service` is a test service for the rehearsal, whose guide is in the docs (Project →
  Plans).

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
     that service. *(Amended 4 November 2026, step H6: a new one at every start, which the host gives the container
     as `SHADE_TOKEN` with `SHADE_API_URL`; see the amendments above.)*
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

## Threat model (completed 4 November 2026 for what is built, step H6)
| Threat | Mitigation |
| --- | --- |
| A service calling SHADE beyond what it declared | A token per service (kind `service`), limited to its declared actions and never one that stays with admins, on the content and data APIs only (never MCP), audited as `service:<name>`; it stops with its approving admin's account and goes when the service is revoked |
| A service's token leaking | Only its hash is kept in SHADE; a new one at every start replaces the last; on the host it is in the 0600 state file, never logged, never answered by a route, never on a `docker` command line (`--env NAME` without its value); audit entries hold its prefix only |
| A service reaching the Docker socket or the machine | The host alone holds the socket; a service's container drops every capability, has `no-new-privileges`, a read-only root, its limits, no mount, no published port, never privileged (checked flag by flag before every `docker run`); an untrusted one runs under gVisor |
| A service reaching other services | A network of its own per service, internal (no way out); only the host joins it |
| A service reaching the host's API | The host joins each service's network for the egress, so its API port is reachable there: every `/v1` route needs `SHADE_HOST_TOKEN`, compared in constant time, which no service is given |
| A service reaching SHADE other than through its token | Only the API origin the operator set (`SHADE_API_URL` on the host) is let through the egress besides the declared hosts; the API still checks the token on every request |
| A service leaking data to an outside host | Declared hosts only, over port 443 through `CONNECT`, every resolved address public, the tunnel pinned to the address checked (no DNS rebinding), redirects checked hop by hop; each decision in its log |
| SHADE reaching a service by a plain address | Never: calls go through the host, only to a running approved service, on a declared port, at its container's address on its own network; a path only (never `/.well-known/shade/`), a short list of headers, size and time limits |
| A service keeping personal data out of reach | It declares it and answers find and erase; a lookup or erase that cannot reach it fails with the reason; the erase asks services before SHADE deletes its own, outside any transaction |
| An image other than the approved one | Pinned by digest, the pulled digest checked, scanned by Trivy (high or critical with a fix refuses it) |
| A compromised host | It holds no SHADE secret beyond each running service's current token and its own `SHADE_HOST_TOKEN`; revoking a service deletes its token at once, and a new `SHADE_HOST_TOKEN` cuts the host off |

## Consequences
- 0002 point 9 gains a fourth adapter; it is amended in the pull request that builds the adapter.
- The choice of 27 October 2026 against a `shade-host` is superseded.
- SHADE's OpenAPI document becomes the contract for other languages, so its stability matters more.
