# 0030 — Long-lived connections for plugin processes

**Status: Accepted** (11 November 2026; proposed 7 November 2026), **built** the same day (see [As built](#as-built-11-november-2026)). Builds on [0008](0008-one-capabilities-declaration.md) (one capabilities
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
   ([0002](0002-an-instance-anywhere-docker-runs.md) point 14) doesn't get them either: its outgoing calls pass the host's egress, to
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
| A plugin reaching an internal service (cloud metadata, the database) through a connection | Same address checks and pinning as `pluginFetch`; no redirect on upgrade | `test/kernel/connections.test.ts` (refusals, internal and mixed answers, a literal address), `apps/api/test/threads/websocket-client.test.ts` (the connection goes to the checked address) |
| A plugin connecting somewhere the admin never agreed to | Hosts and protocols declared and shown on the consent screen; undeclared refused | `test/features/plugin-manager/server/connections.test.ts` |
| A feed flooding the worker's memory | 1 MB per message, backpressure, idle timeout, the process's heap limit | `apps/api/test/threads/websocket-client.test.ts` (too large, too slow, idle), `test/kernel/connections.test.ts` (a stream) |
| A plugin holding many connections | At most 8 per plugin per instance | `apps/api/test/threads/websocket-client.test.ts` (local and shared counts) |
| A token sent to the wrong host after a redirect | No redirects on upgrade; credentials only to their origin | `apps/api/test/threads/websocket-client.test.ts` (an upgrade) and `test/kernel/connections.test.ts` (a stream), each answered with a redirect |

## Consequences
- Device feeds, price streams and chat services can be integrated by a trusted plugin without stepping outside
  SHADE's rules.
- The capability list, the consent screen, the Plugins page and the SDK contract grow by one capability and one
  context member; until 0.1.0 that is a direct change with a release note
  ([0009](0009-the-sdk-contract-and-where-plugins-appear.md)).
- About two days of work with tests, when its first user comes.

## Answered (11 November 2026)
- Accepted and built now, ahead of a first client, rather than waiting for one.

## As built (11 November 2026)
All six points, in one step. The record's words hold; what it left open, as decided while building:

- **The capability (point 1).** `connections` (`kernel/plugins/capabilities/types.ts`, defined in
  `features/plugin-manager/server/capability-definitions.ts`, schema `ConnectionsParamsSchema`): trusted plugins only,
  required or optional, `{ hosts: ['wss://stream.example.com', 'https://events.example.com', 'https://*.example.org'] }`.
  Each entry is a protocol and a host (a wildcard for subdomains), on the default port, and is a line on the consent
  screen and the Plugins page, so a new one asks again. A `ws://` or `http://` entry, an IP address and a local name are
  refused when the declaration is checked.
- **`ctx.connections.open(url, options)` (point 2).** `Connections` is a port on `ServiceContext` (`kernel/ports.ts`) set
  only on the context a process's thread makes for the plugin (`withProcessConnections`,
  `features/plugin-manager/server/connections.ts`): routes, schedules, thread tasks and the sandbox have none, and
  another plugin's hook running in the thread does not inherit it. `open` is async and resolves as the first attempt
  starts: a refusal (FORBIDDEN in `connectionRefusal`'s words, counted in `plugin_refusals` as `capability.connections`)
  throws there, everything after goes to the handlers. Options: `headers`, `protocols`, and the handlers `open`,
  `message`, `closed` and `failed`. The connection has `send` (WebSocket only; false when not open) and `close()`.
- **The rules (point 2).** `kernel/connections.ts` calls the same functions as `pluginFetch` (`checkedAddress` and
  `nodeSend` of `kernel/outbound.ts`): the plugin manager's verdict first (declared host and protocol, default port),
  then every address the name resolves to must be public, and the connection goes to the address checked, TLS checked
  against the name. A WebSocket upgrade or a stream answered with a redirect is refused. Node's own `WebSocket` is not
  used: it connects by host name, so a second lookup would sit between the checks and the connection, which is what the
  pinning is there to prevent. The client is `ws` (the dependency [0031](0031-two-way-connections-with-visitors.md)
  already brought, approved on 11 November 2026 over writing our own protocol code), imported in `apps/api` only
  (`threads/websocket-client.ts`). The kernel declares a port, `WebSocketConnector`, and the process thread passes the
  API's implementation to `withProcessConnections`, so `kernel/connections.ts` has no library. The client hands `ws` a TLS
  socket to the checked address (`createConnection`: no lookup of its own, certificate checked against the name), with
  `followRedirects: false`, `maxPayload` 1 MB (`ws` refuses a longer frame from its header, before reading it) and no
  compression. Without the port (the SDK's `runProcessOnce`) only streams open. A stream is a `GET` read as it comes (`accept-encoding: identity`, status 200).
  Headers the plugin gives go to the address's own origin only, and never `Host`, `Upgrade`, `Connection` or
  `Sec-WebSocket-*`.
- **Limits (point 3).** A message or chunk of at most 1 MB (an over-size frame is refused from its header, before it is
  read); messages are handed over one at a time and in order; a megabyte behind holds the socket back (a WebSocket's
  too: the pump's hold reaches the socket's `pause`, a test with a stand-in socket since 12 November 2026), and 10 seconds
  behind closes it (`too-slow`) with a `closed` event; 2 minutes without data close it (`idle`), and SHADE pings a
  WebSocket every 30 seconds, so a quiet but healthy one stays open; at most 8 open per plugin. The count is shared by
  the threads of a plugin's processes on one worker (a `SharedArrayBuffer` with a slot per thread and the total after
  them, raised by compare and swap only while below 8, so two threads opening the last place get it once;
  `nodeThreadFactory` frees an ended thread's slot, `freeConnectionSlot`), so it is 8 per plugin per worker: with a per-instance process on several workers an instance holds 8 for each. A
  handler that throws is logged under the plugin and the connection goes on.
- **Reconnecting and state (point 4).** The connection manager in the thread (`ConnectionManager`) opens a dropped
  connection again with the crashed process's backoff (1 second doubling to 5 minutes, jitter), asking the capability and
  resolving the address again at every attempt; one that held for a minute starts from the beginning. A refusal at an
  attempt (the capability or the host withdrawn, a redirect) ends it: `failed` with `willReconnect: false`. Failed
  attempts never end the retrying by their number: a feed's outage ends when the feed is back, and the state shows on the
  Plugins page. The thread posts every change of state to the `ProcessSupervisor`, which writes it to
  `plugin_process_status.connections` (migration 0041: kind, scheme and host only, state, attempts, last error scrubbed)
  and the Plugins page lists it under the process's status.
- **Shutdown.** When the process's signal aborts the thread closes every connection (a close frame, the socket destroyed
  a second later) and refuses new ones, also one whose `open` was still checking its address; the thread's `finally`
  closes them too, and a terminated thread takes its sockets
  with it. A stop therefore needs no more than the process's own `stopTimeoutMs` (decision 0002 point 15).
- **Not built.** Nothing of the record is left. The metrics of decision 0019 point 11 do not count connections: a thread's
  registry is not the API's.
- **SDK (decision 0009).** The types `Connections`, `Connection`, `ConnectionOptions`, `ConnectionHandlers`,
  `ConnectionKind`, `ConnectionState` and `ConnectionCloseReason` in the server entry; `runProcessOnce` gives the process
  its `ctx.connections`, and `stubPluginNetwork` stands in for the resolver and the server.

## Revisit when
- A client needs a protocol other than WebSocket or an HTTP stream.
- An untrusted plugin needs a feed: then a bounded, pull-based form through the sandbox, not this capability.
