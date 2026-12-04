# 0006 — Programs beside an instance, and Shade Desk

**Status: Accepted** (points accepted from 21 October 2026; renumbered 26 November 2026). Built: SHADE's side of programs (points 2.4 to 2.8). The host for client code (point 2) is built but not yet released; Shade Desk (point 3) is in its own repository. How SHADE's side is built: `shade/features/programs/README.md`. Amended by [0019](0019-kernel-modules-and-flavours.md) (accepted 2 December 2026, to be built): points 2.4 and 2.6; the body changes with the batch that builds each. Changes: [history](history/0006.md).

## Context
A client's project sometimes needs code SHADE should not run itself: another language, long-running work, a program
with its own ports. TypeScript plugins ([0011](0011-trusted-and-untrusted-plugins.md)) stay the way to extend SHADE in
small steps. This record says where the other code runs, how it is approved, how it and SHADE reach each other, and
where Shade Desk belongs.

## What it decides
1. **No side containers** (15 November 2026, [0002](0002-what-belongs-in-core.md) point 9.4). A plugin that needs a
   container next to SHADE (a headless browser, another runtime) names the client program it requires in its `programs`
   capability ([0011](0011-trusted-and-untrusted-plugins.md)) and calls it through the host (point 2). The program is
   registered and approved on the usual path: an admin approves it on the Programs screen, and the host runs it. A
   plugin never starts a container itself. The `sideContainer` capability and its orchestrator adapters were never
   built and are dropped: two ways to run the same thing.
2. **A host for client code: `shade-programs`.** Programs ("client programs"; called client services until
   15 November 2026, [0002](0002-what-belongs-in-core.md)) are for code in other languages, long-running work and
   anything that needs its own ports. TypeScript plugins, trusted or untrusted, stay the way to extend SHADE itself in
   small steps: routes, hooks, admin pages, starter components. A client's project may use both. The repository and
   its image are `shade-programs` (Dimitri, 16 November 2026, after the programs rename; `shade-services` from
   8 November, `shade-host` from 4 November): `shade-host` read as where SHADE is hosted, and `shade-sidecar` would be
   confused with point 1's side containers (since dropped). In running text, "the host". SHADE's side and the host are
   built; the first release waits for a rehearsal beside a test instance (shade-workspace
   `plans/shade-programs-rehearsal-2026-11-04.md`), with the host's echo example as the test program.
    - **2.1 A separate, public repository** (Apache License 2.0, [0005](0005-releases-docs-and-the-native-flake.md)), with its
      own image and releases. SHADE never needs it: an instance without it runs as before, and nothing in SHADE's core
      names it (0004 point 2).
    - **2.2 What it runs: the client's programs, beside one instance.** A program is code in any language, as a
      container with limits on CPU, memory, disk and processes. It has no inbound route: only the host's sanctioned
      calls reach the ports it declares (point 2.5). One host serves one instance (one client per instance), so one client's
      code never shares a host with another's. It runs client code only; SHADE keeps running as before (Compose,
      Coolify or anything else this record allows). Running SHADE too can be decided later.
    - **2.3 How code arrives: ready-made images.** A developer pushes an image to a registry and names it in the
      program's declaration, pinned by its digest, so what was approved is exactly what runs. The host pulls it by that
      digest, checks Docker holds exactly it, scans it and runs it. Building from a repository can come later.
    - **2.4 SHADE is where people see and approve programs.**
      - A program declares what it needs in a declaration file, in the words of the capabilities declaration
        ([0011](0011-trusted-and-untrusted-plugins.md)): its image, its limits, its ports, the hosts it calls, the
        SHADE actions it uses and the personal data it keeps.
      - An admin registers it and approves it on the Programs screen (Dutch: Programma's) after signing in again with the
        password and two-factor or a passkey and typing its name, as a plugin's approval asks
        ([0011](0011-trusted-and-untrusted-plugins.md) point 6). An admin may revoke it. Both actions stay with admins;
        each step is audited, and approving and revoking raise the `programs` security alert.
      - SHADE reaches the host through a port of its own, set when the host's address and token are (both or neither),
        not through the orchestrator setting; its adapter lives in the API app, so core names no host. Without a
        host, programs are approved but never run or called.
      - Approving registers the declaration with the host without starting it. An admin starts and stops it on the
        Programs screen, which shows the host's status, a program's last log lines and its use (the latest sample and
        the day's highest CPU and memory). Revoking takes it off the host.
    - **2.5 How it reaches SHADE, and SHADE it.**
      - **A token per program**, of kind `program` ([0010](0010-permissions.md)), limited to the actions it declared
        and never one that stays with admins, accepted on the content and data APIs only (never MCP), and audited as
        `program:<name>`. It belongs to the approving admin and stops working when that admin's account does: when it
        is deactivated or removed. Demoting that admin to another role does not stop it, since the token acts as the
        program with its declared actions, never with its owner's; revoking the program deletes it.
      - **A new token at every start.** SHADE keeps only a token's hash, so it can hand the raw token over only when
        it makes one. Every **Start** issues a new token and sends it in the body of the host's start request; the
        host keeps it in its own state (readable by its owner only), so restarts of the program and of the host keep
        using it, never logs it and no route answers it. The container gets it, and SHADE's API address, as
        environment variables, never on a command line. The old token is deleted once the host took the new one, in a
        second transaction, so the call to the host never runs inside one: a start the host refuses deletes the new
        token and leaves the old one working; a program revoked meanwhile keeps no token and is stopped. A start whose
        approving admin is no longer active is refused. With a host, approving shows no token; without one it is shown
        once, for whoever runs the program elsewhere.
      - It calls SHADE's versioned API ([0003](0003-the-code-and-the-api.md)). Clients for other languages are
        generated from the OpenAPI document.
      - **SHADE reaches a program through a sanctioned call, never by plain address** (`pluginFetch` refuses private
        addresses, [0013](0013-capabilities-shade-gives-plugins.md)): the host's call route, only to a running program,
        on a port it declared, at its container's address on its own network, a path only (never `/.well-known/shade/`),
        a short list of headers, 1 MB of body, 10 seconds by default and 60 at most, redirects returned, 5 MB of
        answer, each call in the program's log. Core calls it, and so do trusted plugins through the plugin SDK, only
        for the programs their `programs` capability names ([0011](0011-trusted-and-untrusted-plugins.md)). The SDK's
        testing entry has a fake host for their tests.
    - **2.6 Trust and isolation.** Programs follow plugins' split ([0011](0011-trusted-and-untrusted-plugins.md)). An
      approved program is trusted, for exactly the digest approved, and SHADE registers every program it approves with
      the host as trusted. The host also runs untrusted programs under gVisor, a stronger boundary between their code
      and the host, and refuses to start one where Docker lacks it; nothing in SHADE registers one today. Every program
      runs in a container with every capability dropped, no new privileges, a read-only root, its limits, no mount, no
      published port and a network of its own, never privileged and never with the Docker socket.
    - **2.7 Oversight.**
      - Outgoing calls go through the host's egress with the same rules as `pluginFetch`: declared hosts only, over
        port 443, every resolved address public, the tunnel pinned to the address checked, redirects checked hop by
        hop. The one exception is the instance's own API: the host is told the instance's address as the programs reach
        it (on Coolify usually an internal plain-http one), and a connection to exactly that host and port, or a
        plain-HTTP request to exactly that origin, passes even when the address is private or the port isn't 443.
      - Images are scanned with Trivy before they run: a high or critical finding with a fix refuses the start.
        Signing images can come later.
      - Logs and metrics are kept per program for a set period (14 days by default), each egress decision and each
        call among them.
      - Nothing reaches the Docker socket from a program. The host itself is the one component that holds it, and runs
        separately from SHADE's image.
    - **2.8 Personal data.** A program that keeps personal data declares it (kept per person or per user), serves a
      port, and answers the host's find and erase requests under `/.well-known/shade/personal-data/` for an email (kept
      per person) or user ids (kept per user), called only by the host. Core's privacy source `programs` asks every
      approved one ([0017](0017-privacy-and-the-european-market.md)), so a lookup finds and exports what they keep.
      Erasing a person's data asks the programs first, outside any transaction, before SHADE deletes anything of its
      own: a program that fails stops the erase there, and asking again erases the rest. Deleting a user account erases
      what per-user programs keep through a job. A program that keeps no personal data keeps nothing that must survive
      a restart ([0007](0007-postgres-and-redis.md)).
3. **Shade Desk is a developer tool** for people building on SHADE. It belongs in the docs' developer section and
    stays out of what the business reads.

## Rejected alternatives
- **Side containers started by a plugin or an orchestrator adapter** (point 1): two ways to run the same thing.
- **Calling a program by plain address** (point 2.5): `pluginFetch` refuses private addresses, so SHADE reaches a
  program only through the host's sanctioned call.
- **One host for several clients** (point 2.2): one client's code would share a host with another's.
- **The names `shade-host` and `shade-sidecar`** (point 2): the first read as where SHADE is hosted, the second would be
  confused with side containers.

## Threat model
| Threat | Test |
| --- | --- |
| An editor, custom role, AI account, plugin, program or the system holds the programs actions | `shade/test/features/programs/server/programs.test.ts`, `shade/test/kernel/modules/loader.test.ts` |
| A program is approved without the typed name, the password and a second factor | `shade/test/features/programs/server/programs.test.ts`, `e2e/tests/programs.spec.ts` |
| A program's token reaches MCP, acts beyond its declared uses, or outlives its owner or the program | `shade/test/features/programs/server/programs.test.ts`, `shade/test/features/programs/server/host.test.ts` |
| A raw token is kept, logged or shown beside a host | `shade/test/features/programs/server/host.test.ts`, `apps/api/test/orchestrators/host.test.ts` |
| A plugin calls a program its capability does not name | `shade/test/features/programs/server/host.test.ts`, `shade/module-sdk/test/testing.programs.test.ts` |
| An erase deletes SHADE's data while a program still keeps some | `shade/test/features/programs/server/host.test.ts` |
| A programs route lacks its permission check | `apps/api/test/sweep/access-table.ts`, `shade/test/contract/service-access.ts` |
| A program's outgoing call reaches an undeclared or private address | To be built (SHADE's side); the host's own tests are in shade-programs |
| An unpinned or unscanned image runs | To be built (SHADE's side); the host's own tests are in shade-programs |

## Revisit when
- A client needs images built from a repository or signed, or SHADE run by the host as well (points 2.2 and 2.3).
- The first release of the host has passed its rehearsal (point 2).
- Untrusted programs are to be registered from SHADE (point 2.6).
