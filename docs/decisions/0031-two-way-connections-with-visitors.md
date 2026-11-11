# 0031 — Two-way connections with visitors

**Status: Accepted** (11 November 2026; proposed 7 November 2026). Builds on [0010](0010-services-shade-gives-plugins.md) point 24 (live updates to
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
| Another site opening a connection with a visitor's cookie (cross-site WebSocket hijacking) | Origin checked against the site's addresses before upgrading; the cookie's SameSite | to be built |
| A visitor flooding a container | 64 KB per message, 20 per second, 10 connections per address, schema per message type | to be built |
| A message reaching people it shouldn't | Topics are the plugin's; the handler runs as the visitor, with their abilities | to be built |
| An untrusted plugin passing data to visitors through a socket | `sockets` refused at load and install for an untrusted plugin | to be built |
| A connection outliving a sign-out or a lost ability | Closed on sign-out, on losing the ability, after 30 minutes | to be built |

## Consequences
- Chat, co-editing and live collaboration become possible for a plugin without an outside service.
- The public container role keeps open connections: its memory and connection limits matter, and the reverse proxy
  must pass WebSocket upgrades (documented for Caddy, Traefik and nginx in the docs' *Run SHADE*, *Self-hosting without Coolify*).
- The manifest gains a part (`sockets`), the SDK a handler type and a send function; until 0.1.0 a direct change with
  a release note ([0009](0009-the-sdk-contract-and-where-plugins-appear.md)).
- About two to three days of work with tests, when its first user comes.

## Answered (11 November 2026)
- Accepted and built now, ahead of a first client, rather than waiting for one.

## Revisit when
- One container's connections are not enough for a client: then a dedicated container role for sockets.
- A frontend framework can't hold a WebSocket where it renders islands.
