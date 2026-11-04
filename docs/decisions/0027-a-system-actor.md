# 0027 — A system actor

**Status: Accepted** (4 November 2026), **to be built**. Written for the refinement review's finding "hand-built system contexts"
(kernel 13). It amends [0006](0006-accounts-roles-and-permissions.md) and [0008](0008-one-capabilities-declaration.md)
in the pull request that builds it.

## Context
Work nobody signed in started runs with a context somebody built by hand, each a little differently:
- the worker's schedules and core's background work act as `{ id: SYSTEM_ACTOR_ID, role: 'admin', name: … }`: an admin,
  so they may do anything, and the audit log shows a made-up admin;
- notify's channels send with no actor at all (`actor: null`), which passes only because the email service checks no
  permission;
- the sandbox bridge read as a made-up `ai` actor (now the plugin's own reader, refinement review);
- the runtime builds `systemContext(name)` in two places (`bootstrap/runtime.ts`, `bootstrap/worker.ts`) with the same
  fake admin.
Plugins have their own actor ([0008](0008-one-capabilities-declaration.md)): `pluginActor`, holding only its `uses`.
Core's own background work has none.

## Decision
1. **A `system` role**, beside the team's roles and `plugin`: the actor of core's own work that no person started. It
   holds the actions core's background work needs, listed in one place (`SYSTEM_ACTIONS` in the kernel: publishing
   what is due, retention, alerts, the queue's deliveries), not every action: a background job that tries anything
   else is refused like any actor.
2. **`systemContext(runtime, name, via)`** in the kernel builds it, once: the API's two copies, notify's channel
   context and the worker's go. The audit log shows `system: <name>` (`publishing.schedules`, `retention`).
3. **The email service checks a permission** like every service ([0004](0004-the-code-and-the-api.md)):
   `email.send` for core's own mail, held by `system` and by the actions that send mail on a person's behalf; a
   plugin's mail keeps its `email` capability.
4. A plugin's own work keeps `pluginActor` ([0008](0008-one-capabilities-declaration.md)); nothing here widens a plugin.

## Rejected alternatives
- **Keeping the fake admin**: background work can do whatever an admin can, and a mistake in it is a mistake with every
  right.
- **No actor for background work**: every service would need a second way to say "core may do this", which is what a
  role already is.

## Consequences
- The audit log tells core's background work from a person, and a bug in a schedule cannot do what an admin can.
- `SYSTEM_ACTIONS` is one more list to keep: a new background job adds what it needs there, in the same pull request.
