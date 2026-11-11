# 0030 — Long-lived connections for plugin processes

**Status: Accepted** (11 November 2026; proposed 7 November 2026). Builds on [0008](0008-one-capabilities-declaration.md) (one capabilities
declaration; point 3, every outbound host declared) and [0010](0010-services-shade-gives-plugins.md) (point 16,
processes on the worker; point 26, thread tasks; outgoing calls through `pluginFetch`). Once accepted, it amends
[0008](0008-one-capabilities-declaration.md) (the capabilities table) and [0010](0010-services-shade-gives-plugins.md)
(a point beside 16) in the pull request that builds it. Written ahead of its first user; Dimitri chose to build it now.

## Context
A plugin calls out through one gate (`shade/kernel/outbound.ts`): `pluginFetch` for a trusted plugin, `fetch` through
the sandbox's egress for an untrusted one. The gate allows a request and its answer over HTTP(S), to a declared host,
on a checked public address pinned against DNS rebinding, with at most five redirects, 10 seconds and 5 MB per call.

Some client systems need a connection that stays open: a broker or device feed over WebSocket (`wss://`), an
exchange's price stream, a chat service, an event stream (`text/event-stream`) that runs for hours. None of these fit
a 10-second call. A trusted plugin runs in SHADE's process and could open such a connection with a library of its own,
but that would pass by the gate: no address checks, nothing on the consent screen, no limits. Processes
(`kernel/processes/supervisor.ts`, [0010](0010-services-shade-gives-plugins.md) point 16) already give long-running
work a home: supervised on the worker container role, each in a worker thread with a heap limit (`memoryMb`, 64 to
256, within `SHADE_PROCESSES_MEMORY_MB`) and a heartbeat every 5 seconds, restarted with backoff, a singleton once per
instance on a Redis lease. Thread tasks (`kernel/plugins/thread-tasks.ts`, point 26) use the same worker-thread
machinery for bounded work, at most a minute per run, in any container role; a connection that stays open for hours
does not fit them.

## Decision
1. **A new capability, `connections`**, for trusted plugins' processes only. Its declaration names each host and
   protocol: `wss://` (WebSocket) and `https://` streams (event streams, long responses read as a stream). The
   consent screen and the Plugins page show them, as `network` hosts are shown.
2. **One way to open them**: `ctx.connections.open(url, options)` inside a process, never in a route, a schedule, a thread
   task or the sandbox. It goes through the same address rules as `pluginFetch` (`kernel/outbound.ts`) (declared host, public address checked and pinned,
   TLS checked against the name, no redirect on a WebSocket upgrade), so there is still one set of rules for leaving
   SHADE.
3. **Limits per connection**, set by SHADE: a message or chunk at most 1 MB, a rate of incoming data the process must
   keep up with (else the connection closes and is reported), an idle timeout (no data and no ping for 2 minutes), and
   at most 8 open connections per plugin per instance. Credentials go only to the origin they were given for.
4. **Reconnecting is the supervisor's**: a dropped connection is opened again with backoff (as a crashed process is
   restarted), the plugin gets `open`, `message`, `closed` and `failed` events, and the Plugins page shows each
   connection's state next to its process.
5. **Not for untrusted plugins**: the sandbox has no processes; an untrusted plugin keeps request-and-answer calls only.
6. **Raw TCP, SMTP, FTP and database protocols stay out.** A client service on shade-services
   ([0024](0024-a-host-for-client-code.md)) doesn't get them either: its outgoing calls pass the host's egress, to
   declared public hosts on port 443 only (point 7 there). It can hold a long-lived connection over 443 in a language
   of its own, and a trusted plugin reaches it with `callService` (its `services` capability). A client system that
   needs another protocol or a private network (an ERP over a VPN, SOAP inside the client's network) needs a decision
   of its own, on shade-services' egress, not this capability.

## Rejected alternatives
- **Letting trusted plugins open sockets themselves**: works, but bypasses the address rules, the consent screen and
  every limit; reviewing each plugin's network code by hand doesn't scale.
- **Raising `pluginFetch`'s timeout and size**: a stream is not a long call; it needs reconnecting, backpressure and
  per-message limits that a single call has no place for.
- **Opening them in a thread task** ([0010](0010-services-shade-gives-plugins.md) point 26): a thread task runs at
  most a minute and is terminated when it returns; a connection needs a home that lasts and is restarted, which is
  what a process is. The connections reuse the process threads' machinery, which thread tasks already share.
- **Allowing it in routes**: a route answers a request in seconds; a connection held by a route would die with the
  container role's request handling and multiply per container.

## Threat model
| Threat | Mitigation | Test |
| --- | --- | --- |
| A plugin reaching an internal service (cloud metadata, the database) through a connection | Same address checks and pinning as `pluginFetch`; no redirect on upgrade | to be built |
| A plugin connecting somewhere the admin never agreed to | Hosts and protocols declared and shown on the consent screen; undeclared refused | to be built |
| A feed flooding the worker's memory | 1 MB per message, backpressure, idle timeout, the process's heap limit | to be built |
| A plugin holding many connections | At most 8 per plugin per instance | to be built |
| A token sent to the wrong host after a redirect | No redirects on upgrade; credentials only to their origin | to be built |

## Consequences
- Device feeds, price streams and chat services can be integrated by a trusted plugin without stepping outside
  SHADE's rules.
- The capability list, the consent screen, the Plugins page and the SDK contract grow by one capability and one
  context member; until 0.1.0 that is a direct change with a release note
  ([0009](0009-the-sdk-contract-and-where-plugins-appear.md)).
- About two days of work with tests, when its first user comes.

## Answered (11 November 2026)
- Accepted and built now, ahead of a first client, rather than waiting for one.

## Revisit when
- A client needs a protocol other than WebSocket or an HTTP stream.
- An untrusted plugin needs a feed: then a bounded, pull-based form through the sandbox, not this capability.
