# Live updates

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

How it works, and its rules: [Live updates](https://docs.shadehq.dev/developers/live) in the developer docs.

## Code

- `shade/kernel/plugins/define.ts`: `PluginRoute.live`, `LIVE_TOPIC` and `routeLiveProblems` (the loader refuses
  `live` on session or token routes, on other methods, without an `answer` or with a `cache`).
- `shade/kernel/plugins/capabilities/lines.ts`: the `live` capability's lines are the routes with `live` (`GET /order-status`);
  `features/live/server/manifest.ts` registers it, for both kinds of plugin (decision 0028), may be optional. An
  untrusted plugin's public GET route names its topic (`live: 'order:{id}'`) and it sends updates through the bridge
  (`live.send`); the controller streams a route that answers a whole Response, as the sandbox's do.
- `shade/features/live/server/live.ts` (foundation): `sendLiveUpdate(ctx, topic)`: only from the context SHADE gave
  the plugin's code (FORBIDDEN otherwise), with the `live` capability, a topic of the allowed letters (VALIDATION
  otherwise); fire and forget through `announce`. `liveChannel(plugin, topic)` names the channel.
- `apps/api/src/http/live.ts`: `wantsLiveUpdates` and `liveStream` (Hono's `streamSSE`: a `ready` event with
  `retry: 5000`, then `changed` events). `apps/api/src/http/controllers/plugins.ts` streams instead of answering when a
  live route is asked for `text/event-stream` and its plugin's optional `live` capability is not skipped.
- On the website plugin's pages (the website editor's packages, which core doesn't use): `@shadestack/tree`
  (`events.ts`): `repeat.live` on a `callRoute` action. `@shadestack/render` (`island.ts`): `IslandOptions.listen`, by
  default `listenForChanges` (also in `@shadestack/render/island`). A frontend of its own listens with
  `text/event-stream` on the same route.
- The plugin SDK's server entry exports `sendLiveUpdate`.

## The switch

Optional (`optional: true` in `feature.ts`): an admin switches it off under Settings, Features (decision 0032 point 5, `features/settings/server/features.ts`, `kernel/features.ts`). Off: A live route asked for `text/event-stream` answers as usual instead of streaming (`apps/api/src/http/controllers/plugins.ts`), and `sendLiveUpdate` is refused with NOT_FOUND (`CapabilityDefinition.feature`). Tables and rows stay. Tested in `test/features/settings/server/features.test.ts` and `e2e/tests/features.spec.ts`.

## Tests

- `apps/api/src/routes/plugin-live.test.ts` (Postgres, Redis in memory): a topic's updates reach whoever may read the
  route, after it ran, and only that topic's; no stream for a refused call or a user route without a user; the answer
  as usual while the optional capability is off; at most 10 streams per address; `sendLiveUpdate` only from a
  plugin's own context with a topic of the allowed letters.
- `shade/kernel/plugins/loader.test.ts`: which routes may be live, and the capability's lines.
- `packages/render/src/island.test.ts`: a live repeating call asks again at once, skips the scheduled call, and stops
  listening when it is done or fails.
- The shop: `shade-plugin-commerce` `server/service.test.ts` ("tells the pages that show an order's status when it
  changes") and `e2e/site/shop.spec.ts` ("the order page shows the payment as soon as it comes in"), with the fake
  Mollie's **Betalen, later bevestigd** button, which pays two seconds after the customer is back.
