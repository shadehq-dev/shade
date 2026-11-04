# 0025 — Events between plugins

**Status: Accepted** (4 November 2026), **to be built**, trusted plugins first. Written for the refinement review's finding "plugin-to-plugin events"
(kernel 15, plugins 14). Dimitri answered its questions the same day.

## Context
A plugin tells other systems about its changes through outgoing webhooks ([0010](0010-services-shade-gives-plugins.md)
point 20): the shop sends `order.paid`, `order.refunded` and the rest to the addresses an admin set up. Another plugin
on the same instance cannot hear them. A loyalty plugin that gives points for a paid order, or an invoicing plugin for
a bookkeeping package, would have to receive SHADE's own webhook over the internet, or read the shop's tables, which
it may not ([0007](0007-trusted-and-untrusted-plugins.md): a plugin keeps to its own data).

Core already has hooks, but only for core's events (an entry saved, a form submitted, addresses moved), declared in
each feature's `server/hooks.ts`. Plugins can contribute to each other (`contributes`, [0009](0009-the-sdk-contract-and-where-plugins-appear.md)),
which is data, not events.

## Decision
1. **A plugin's declared webhook events are its events for other plugins too.** The `webhooks` capability's `events`
   ([0010](0010-services-shade-gives-plugins.md) point 20) already names each event with what it means; a separate
   declaration would only repeat it. A plugin with events but no addresses on the Webhooks screen still has listeners.
2. **A plugin listens with `on`**, a manifest part: `on: { 'commerce.order.paid': (ctx, event) => … }`. It needs a new
   capability, `events`, whose lines are the events it hears ("hears commerce.order.paid"), so the consent says what it
   learns of another plugin's changes; a new event asks again. Trusted plugins only at first.
3. **Delivery goes through the queue** ([0010](0010-services-shade-gives-plugins.md) point 19), written with the change
   (`sendWebhookEvent` in the change's `inTransaction`) and run after the commit: a listener never sees a change that
   rolled back, never slows the change down, and is retried with backoff when it throws. Each listener is one job, on
   the worker container role, as the plugin itself (`asPlugin`).
4. **What a listener gets** is the event's `data` as the sender wrote it, the sender's name and the time. It reaches
   nothing of the sender's beyond that: no tables, no settings, no context.
5. **Failures** count on the listener's health card ([0010](0010-services-shade-gives-plugins.md) point 23), and a job
   past its retries is in the error log as `plugin:<listener>`, scope `events`.

## Answered (4 November 2026)
- **Untrusted plugins don't listen, for now.** Listening opens to them later, with the sandbox called at
  `POST /__shade/events/<event>` as for schedules in [0023](0023-schedules-for-untrusted-plugins.md), when an
  untrusted plugin needs it.
- **A listener is always optional**: while the sender is off or not installed it hears nothing. A plugin that cannot
  work without the sender says so with `requires` ([0009](0009-the-sdk-contract-and-where-plugins-appear.md)), as it
  can today; an event is never required on its own.

## Rejected alternatives
- **Plugins calling each other's functions**: it ties their versions together and lets one run the other's code with
  its own rights.
- **Listening to SHADE's own webhooks over the network**: it leaves the instance and comes back, and needs an address
  and a secret for something that never left the server.
- **Listeners inside the change's transaction**: a slow or failing listener would hold up or undo the sender's change.

## Consequences
- The shop's `order.*` events reach a loyalty or bookkeeping plugin without either knowing the other's code.
- The queue gets its first plugin-facing user; plugins' own queues ([0010](0010-services-shade-gives-plugins.md) point
  19) can follow the same path.
