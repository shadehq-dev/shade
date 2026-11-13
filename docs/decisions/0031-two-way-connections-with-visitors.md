# 0031 — Two-way connections with visitors

**Status: Accepted** (11 November 2026; proposed 7 November 2026), **built** the same day (see *As built*). Builds on [0010](0010-services-shade-gives-plugins.md) point 24 (live updates to
visitors) and [0011](0011-visitors-routes-and-groups.md) (the user API). Once accepted, it amends
[0008](0008-one-capabilities-declaration.md) (the `live` row), [0010](0010-services-shade-gives-plugins.md) point 24
and [0011](0011-visitors-routes-and-groups.md) (a new kind of route) in the pull request that builds it. Written ahead of its first user; Dimitri chose to build it now.

## Context
Live updates reach visitors as Server-Sent Events (`apps/api/src/http/live.ts`): a page keeps a stream open on a live
route, SHADE only says "changed, ask again", and the page asks through the route itself, with its auth and rate
limits. A stream lasts 5 minutes and reopens, is kept alive with a comment every 25 seconds, and one address keeps at
most 10 open per container; updates cross containers through Redis. That covers order status, notifications, booking
changes and dashboards. Untrusted plugins have live updates too
([0028](0028-more-capabilities-for-untrusted-plugins.md) point 1), because an update carries no data.

It does not cover two-way traffic with little delay: a chat between a visitor and a team member, several people
editing one thing together, a live game or a shared whiteboard. Each would need many small messages in both
directions; doing it with a route call per message works but is slow and heavy.

## Decision
1. **A trusted plugin may declare a socket route** in its manifest (`sockets`), with the same auth choices as user
   routes (`'public'`, `'user'`, `{ user: '<ability>' }`), served on the public container role at
   `/api/v1/user/<plugin>/…`. The `live` capability covers it for a trusted plugin; the consent screen says the plugin
   keeps two-way connections with visitors. An untrusted plugin keeps live's "ask again" only: socket messages carry
   data, which is why 0028 could open `live` to the sandbox and can't open this.
2. **The upgrade is checked like a call**: the route's auth (the `shade_user.*` cookie), its rate limit, the page's
   origin against the site's addresses (Settings → Other frontends), before the WebSocket is accepted. A refused
   upgrade gets an ordinary HTTP answer.
3. **Messages are JSON, at most 64 KB**, validated by a schema the plugin declares per message type; an invalid one
   closes the connection. At most 20 messages a second per connection and 10 open connections per address per
   container, both settable lower by the plugin.
4. **Across containers through Redis**: a plugin sends to a topic (a room, a user), and every container passes it on to
   its own connections, as live updates do now. The plugin's handler runs per message with the visitor as actor, so
   permissions and the audit log work as for a route call.
5. **Ends cleanly**: a connection closes after 30 minutes (the browser opens a new one through the checks again), when
   the visitor signs out or loses the ability, and when the plugin is switched off.
6. **The islands get an action and a state type** for it later (a socket state holding the last messages), within the
   islands' bundle budget (`@shadestack/render/island`, [0017](0017-frontends-and-the-rendering-core.md)). They are the
   website plugin's engine, not core's ([0013](0013-website-editing-is-an-official-plugin.md)): core gives the socket
   route and the SDK's handler and send function only. Until then a plugin's own client code uses it.
7. **Server-Sent Events stay** for one-way updates: they work through every proxy and need nothing new.

## Rejected alternatives
- **A route call per message**: works today, but every message pays a full request with auth; too slow and heavy for
  chat or co-editing.
- **A hosted real-time service**: SHADE runs with no outside services ([0001](0001-what-shade-is.md)); an instance
  must work on its own.
- **WebSockets for everything, live updates included**: Server-Sent Events are simpler, pass proxies more easily and
  already work.

## Threat model
| Threat | Mitigation | Test |
| --- | --- | --- |
| Another site opening a connection with a visitor's cookie (cross-site WebSocket hijacking) | Origin checked against the site's addresses before upgrading; the cookie's SameSite | `apps/api/test/http/sockets.test.ts`: "refuses an upgrade like a call, as ordinary HTTP, before anything opens (point 2)" |
| A visitor flooding a container | 64 KB per message, 20 per second, 10 connections per address, schema per message type | `sockets.test.ts`: "closes on a message that is not valid: text, JSON, a declared type and its schema (point 3)", "limits what one connection and one address may do (point 3)", "keeps ten connections per address, whatever the socket says" |
| A message reaching people it shouldn't | Topics are the plugin's; the handler runs as the visitor, with their abilities | `sockets.test.ts`: "passes a visitor's message to the plugin as the visitor, and sends to every connection of the topic only (points 3 and 4)" |
| An untrusted plugin passing data to visitors through a socket | `sockets` refused at load and install for an untrusted plugin | `shade/test/features/live/server/sockets.test.ts`: "refuses an untrusted plugin that has sockets"; a sandbox package's strict manifest schema has no `sockets` key |
| A connection outliving a sign-out or a lost ability | Closed on sign-out, on losing the ability, after 30 minutes | `sockets.test.ts`: "closes when the visitor signs out or loses the ability (point 5)", "closes after the connection's time is up, and when the container stops (point 5)", "closes when the plugin or the live feature is switched off (point 5), and refuses new connections" |

## Consequences
- Chat, co-editing and live collaboration become possible for a plugin without an outside service.
- The public container role keeps open connections: its memory and connection limits matter, and the reverse proxy
  must pass WebSocket upgrades (documented for Caddy, Traefik and nginx in the docs' *Run SHADE*, *Self-hosting without Coolify*).
- The manifest gains a part (`sockets`), the SDK a handler type and a send function; until 0.1.0 a direct change with
  a release note ([0009](0009-the-sdk-contract-and-where-plugins-appear.md)).
- About two to three days of work with tests, when its first user comes.

## Answered (11 November 2026)
- Accepted and built now, ahead of a first client, rather than waiting for one.

## As built (11 November 2026)
Built in one pull request, all points but the islands' part of point 6; the docs' guide is *Live updates*, section
*Two-way connections: sockets*.

- **Dependency.** Node has no WebSocket server, so `ws` 8.22.0 (MIT, no dependencies, the library behind most Node
  WebSocket servers; already in the lockfile through tooling) is a dependency of `apps/api`, with `@types/ws` 8.18.2
  for development. Dimitri approved it on 11 November 2026, because Node has no WebSocket server of its own. It is
  imported in one file, `apps/api/src/http/sockets.ts`, in `noServer` mode with compression off
  (`perMessageDeflate: false`) and a 64 KB frame limit. Everything else is core, without a Node import (the admin's
  bundle reaches the kernel).
- **Point 1.** The manifest part `sockets` is the live feature's (`shade/features/live/server/manifest.ts`,
  `sockets.ts`): `path`, `auth`, `rateLimit`, `messages`, `maxMessagesPerSecond`, `maxConnectionsPerAddress`, `topics`,
  `message`. `{ user: '<ability>' }` names an ability of the plugin's own roles (another plugin's is not offered yet).
  Its lines join the consent under `live` (`socket /rooms/:room (user: chat.talk)`) and, for user sockets, under
  `users`; the `live` row's description in the Plugins page says the plugin keeps two-way connections with visitors. A
  part without `untrusted` is refused for an untrusted plugin, at load and in a sandbox package (strict schema).
- **Point 2.** The server's `upgrade` event becomes a Fetch request of the API's own app (`attachSockets`), so an
  upgrade passes the app's middleware and then `socketUpgrade` (`apps/api/src/http/controllers/sockets.ts`), in this order:
  the socket, plugin, `live` feature and capability (404); the page's `Origin` against the site's origin and the
  other frontends' (403; none sent is refused too); the rate limits as a user route's (429); the signed-in user, their
  ability and the plugin's `topics` (401, 403, or the plugin's own error); this address's open connections (429); then the
  Redis subscriptions (503). A refusal is written on the raw socket as ordinary HTTP; only an admitted upgrade reaches
  `ws`. The `Sec-Fetch-Site: cross-site` check of user routes applies too.
- **Point 3.** `{ type, data }` JSON text only; the type must be one of the socket's `messages`, and `data` is parsed by
  its schema. Binary closes with 1003, JSON that is not that shape or whose data does not fit with 1007, an unknown type
  or more than 20 (or the plugin's lower number) a second with 1008, a frame over 64 KB with 1009. Messages of one
  connection run one after the other, at most 50 waiting. Per address: 10 open connections per container in all, and the
  plugin's `maxConnectionsPerAddress` for its socket.
- **Point 4.** `sendSocketMessage(ctx, topic, type, data)` (the SDK's server entry; the `live` capability, the plugin's
  own context) publishes on the channel `socket:<plugin>:<topic>`; every container's connections subscribed to it
  send the text on. The messages port gained an optional `data` for these channels only (up to 66,000 characters);
  every other message still says "re-read". The handler runs per message as the plugin's own actor with
  `message.user` and the roles as they are now, like a user route (`forPlugin`, `bindRequestUser`). A `ShadeError` goes
  back as an `error` message; any other error closes with 1011 and goes to the error log (`scope: 'socket'`).
  In a transaction (`inTransaction`) `sendSocketMessage` publishes once it commits, as `sendLiveUpdate` does (codebase
  review F6, 13 November 2026): a message carries its data, so a rollback must never have reached visitors. Without
  Redis it fails with UNAVAILABLE before the change; a publish that fails after the commit goes to the error log
  (`scope: 'socket'`) and the change stays.
- **Point 5.** A connection closes with 1001 after 30 minutes and when its container stops (`endSockets`, with the live
  streams, within the grace of 0002 point 15); every 15 seconds it checks that the plugin, the live feature and the `live`
  capability are on (4404) and that the user still has a session and the ability (4403). So a sign-out or a lost ability
  closes it within 15 seconds, not at once. A connection that does not answer a ping (every 25 seconds) is cut, and one
  with over 1 MB unsent is closed with 1013. Metrics (0019 point 11): `shade_socket_connections_open`,
  `shade_socket_closes_total{reason}`, `shade_socket_messages_total{direction}`.
- **Point 7.** Server-sent events are untouched.
- **Amends.** [0008](0008-one-capabilities-declaration.md) (the `live` row covers sockets), [0010](0010-services-shade-gives-plugins.md)
  point 24 and [0011](0011-visitors-routes-and-groups.md) (a socket is a user route that upgrades); each says so.
- **Next.** Point 6, the islands' action and state for a socket, with the website plugin. A dedicated container role
  for sockets and a cap on connections per container (not just per address) wait for the "Revisit when" cases. A
  renewed session cookie is not passed on in the upgrade's answer, and abilities of a required plugin
  (`<plugin>:<ability>`) are not offered for sockets yet.

## Revisit when
- One container's connections are not enough for a client: then a dedicated container role for sockets.
- A frontend framework can't hold a WebSocket where it renders islands.
