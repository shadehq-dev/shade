# 0024 — A host for client code

**Status: Accepted** (4 November 2026). Written from Dimitri's description of 3 November 2026; he answered its
questions the same day (points 2, 3, 6 and 7) and chose its name on 4 November 2026. Built through the shade-host
plan's steps H1 to H6; what is left is H6's rehearsal beside a test instance and the host's first release.

## Context
A client's software is SHADE, the plugins it needs and one plugin of its own ([0001](0001-what-shade-is.md)). Plugins
are TypeScript, run in SHADE's process (trusted) or in the `workerd` sandbox (untrusted;
[0007](0007-trusted-and-untrusted-plugins.md)). Some client work fits neither:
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
its own servers, with no outside platform to depend on. This supersedes the choice of 27 October 2026 against a
separate host.

## Decision
1. **A separate, public repository, `shade-host`** (Apache License 2.0, [0020](0020-releases-licence-and-names.md)),
   with its own image and releases. SHADE never needs it: an instance without it runs as before, and nothing in
   SHADE's core names it ([0001](0001-what-shade-is.md), no assumed host).
2. **What it runs: the client's services, beside one instance.**
   - A service is code in any language, as a container with limits on CPU, memory, disk and processes. It has no
     inbound route: only the host's sanctioned calls reach the ports it declares (point 5).
   - One host serves one SHADE instance ([0002](0002-an-instance-anywhere-docker-runs.md): one client per instance),
     so one client's code never shares a host with another's.
   - It runs client code only. SHADE itself keeps running as before (Compose, Coolify or anything else 0002 allows);
     running SHADE too can be decided later.
3. **How code arrives: ready-made images.** A developer pushes an image to a registry and names it in the service's
   declaration, pinned by its digest (`<image>@sha256:…`), so what was approved is exactly what runs. The host pulls
   it by that digest, checks Docker holds exactly it, scans it and runs it. Building from a repository (a Dockerfile,
   buildpacks) can come later.
4. **SHADE is where people see and approve services** (`shade/features/services`).
   - A service declares what it needs in `service.json` (`ServiceDeclaration`, mirroring shade-host's schema), in the
     words of the capabilities declaration ([0008](0008-one-capabilities-declaration.md)): its image, its limits, its
     ports, the hosts it calls (`network.hosts`), the SHADE actions it uses (`uses`) and the personal data it keeps
     (`personalData`).
   - An admin registers it and approves it on the Services screen (Dutch: Diensten) after signing in again with the
     password and two-factor or a passkey and typing its name, as a plugin's approval asks
     ([0007](0007-trusted-and-untrusted-plugins.md) point 6). An admin may revoke it. The actions are `services.read`
     and `services.manage`, admins only; each step is audited (`services.register`, `services.approve`,
     `services.revoke`, `services.start`, `services.stop`), and approving and revoking raise the `services` security
     alert.
   - SHADE reaches the host through a port of its own, `ServiceHost` (`ctx.host`), set when `SHADE_HOST_URL` and
     `SHADE_HOST_TOKEN` are (both or neither, read only by `config.ts`). Its adapter, `host`, lives in
     `apps/api/src/orchestrators/host.ts`, so core names no host. Without a host, services are approved but never run
     or called.
   - Approving registers the declaration with the host without starting it. An admin starts and stops it on the
     Services screen, which shows the host's status, a service's last log lines and its use (the latest sample and the
     day's highest CPU and memory). Revoking takes it off the host.
5. **How it reaches SHADE, and SHADE it.**
   - **A token per service**, of kind `service` ([0006](0006-accounts-roles-and-permissions.md)), limited to the actions
     it declared and never one that stays with admins, accepted on the content and data APIs only (never MCP), and
     audited as `service:<name>`. It belongs to the approving admin and stops working when that admin's account does;
     revoking the service deletes it.
   - **A new token at every start.** SHADE keeps only a token's hash, so it can hand the raw token over only when it
     makes one. Every **Start** issues a new token and sends it in the body of the host's start request; the host
     keeps it in its state (mode 0600, in a folder of mode 0700), so restarts of the service and of the host keep
     using it, never logs it and no route answers it. The container gets `SHADE_TOKEN` and `SHADE_API_URL` as
     environment variables, passed to `docker run` by name only, never on a command line. The old token is deleted
     once the host took the new one, in a second transaction, so the call to the host never runs inside one: a start
     the host refuses deletes the new token and leaves the old one working; a service revoked meanwhile keeps no token
     and is stopped. A start whose approving admin is no longer active is refused (`services.errors.tokenStopped`).
     With a host, approving shows no token; without one it is shown once, for whoever runs the service elsewhere.
   - It calls SHADE's versioned API ([0004](0004-the-code-and-the-api.md)). Clients for other languages are
     generated from the OpenAPI document.
   - **SHADE reaches a service through a sanctioned call, never by plain address** (`pluginFetch` refuses private
     addresses, [0010](0010-services-shade-gives-plugins.md)): the host's `POST /v1/services/:name/call`, only to a
     running service, on a port it declared, at its container's address on its own network, a path only, a short list
     of headers (`SERVICE_CALL_HEADERS`), 1 MB of body, 10 seconds by default and 60 at most, redirects returned, 5 MB
     of answer, each call in the service's log. Core calls it with `callService(ctx, name, request)`, and so do trusted
     plugins through the plugin SDK, only for the services their `services` capability names
     ([0008](0008-one-capabilities-declaration.md)). The SDK's testing entry has `fakeServiceHost` for their tests.
6. **Trust and isolation.** Services follow plugins' split ([0007](0007-trusted-and-untrusted-plugins.md)). An
   approved service is trusted, for exactly the digest approved, and SHADE registers every service it approves with
   the host as trusted. The host also runs untrusted services (`trusted: false`) under gVisor, a stronger boundary
   between their code and the host, and refuses to start one where Docker lacks it; nothing in SHADE registers one
   today. Every service runs in a container with every capability dropped, `no-new-privileges`, a read-only root, its
   limits, no mount, no published port and a network of its own, never privileged and never with the Docker socket.
7. **Oversight.**
   - Outgoing calls go through the host's egress with the same rules as `pluginFetch`: declared hosts only, over port
     443, every resolved address public, the tunnel pinned to the address checked, redirects checked hop by hop. The
     one exception is the instance's own API: the host's `SHADE_API_URL` (required) is the instance's address as the
     services reach it, on Coolify usually an internal plain-http one, and a `CONNECT` to exactly that host and port,
     or a plain-HTTP request to exactly that origin, passes even when the address is private or the port isn't 443.
   - Images are scanned with Trivy before they run: a high or critical finding with a fix refuses the start. Signing
     images can come later.
   - Logs and metrics are kept per service for a set period (`SHADE_HOST_KEEP_DAYS`, 14 days by default), each egress
     decision and each call among them.
   - Nothing reaches the Docker socket from a service. The host itself is the one component that holds it, and
     runs separately from SHADE's image.
8. **Personal data.** A service that keeps personal data declares it (`personalData`, kept per `person` or per
   `user`), serves a port, and answers `POST /.well-known/shade/personal-data/find` (`{ records }`) and `…/erase`
   (`{ deleted }`) for `{ email }` (`kept: person`) or `{ userIds }` (`kept: user`), called only by the host. Core's
   privacy source `services` asks every approved one ([0018](0018-privacy-and-the-european-market.md)), so a lookup
   finds and exports what they keep. Erasing a person's data asks the services first, outside any transaction, before
   SHADE deletes anything of its own: a service that fails stops the erase there, and asking again erases the rest.
   Deleting a user account erases what `kept: user` services keep through a job (`services.erase-accounts`). A
   service that keeps no personal data keeps nothing that must survive a restart
   ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)).

## Where plugins end and services begin
TypeScript plugins, trusted or untrusted, stay the way to extend SHADE itself in small steps: routes, hooks, admin
pages, starter components. Services are for code in other languages, long-running work and anything that needs its
own ports. A client's project may use both.

## Name
The repository and its image are `shade-host` (Dimitri, 4 November 2026); in running text, "the host".

## Rejected alternatives
- **Plugins in other languages inside SHADE's process or sandbox:** one runtime for every language is out of reach,
  and the sandbox's guarantees are `workerd`'s.
- **Only Coolify, through the `coolify` adapter:** it runs containers but gives SHADE's admins no consent, no
  audit and no scoped API token per service. With Coolify's scoped tokens the adapter stays possible, so instances on
  Coolify keep working without the host.

## Threat model
| Threat | Defence |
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

SHADE's side is tested in `shade/features/services/server/services.test.ts` and `host.test.ts`,
`apps/api/src/orchestrators/host.test.ts` and `e2e/tests/services.spec.ts`; the host's in shade-host's own suite.

## Consequences
- [0002](0002-an-instance-anywhere-docker-runs.md) point 9's port runs the client's services too, through the
  `ServiceHost` port and its `host` adapter rather than `SHADE_ORCHESTRATOR`.
- SHADE's OpenAPI document becomes the contract for other languages, so its stability matters more.
- The host's first release waits for the rehearsal beside a test instance (shade-workspace:
  plans/shade-host-rehearsal-2026-11-04.md), with shade-host's `examples/echo-service` as the test service.

## History
- 4 November 2026: step H2 built (services, their approval and a token per service in SHADE).
- 4 November 2026: step H5 built (the `ServiceHost` port, starting and stopping, sanctioned calls, personal data).
- 4 November 2026: step H6 built before its rehearsal (a new token at every start, the egress exception for SHADE's
  API, logs and metrics on the Services screen, the erase asking services first).
