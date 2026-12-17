import { registerWebhooksBridge } from '../../../modules/packages/packages/server/index.ts'
import { countOldWebhookSecrets, resealWebhookSecrets, sampleWebhookSecrets } from './secrets-rotation.ts'
// deliveries.ts, not webhooks.ts: this file must not load the part's event subscription (RS9g).
import { failedWebhooksOf } from './deliveries.ts'

/*
 * webhooks' bridge to the module manager (RS9g's inversion of the `packages -> webhooks` pair): the always-on packages
 * module counts a module's failed deliveries in its health and reseals webhook secrets when the instance key rotates,
 * and imports no switched module — webhooks registers what it gives here at load, through the packages module's front
 * door.
 */
registerWebhooksBridge('webhooks', {
  failedDeliveriesOf: (ctx, plugin) => failedWebhooksOf(ctx, plugin),
  countOldSecrets: (ctx, vault) => countOldWebhookSecrets(ctx, vault),
  resealSecrets: (ctx, vault, batchSize) => resealWebhookSecrets(ctx, vault, batchSize),
  sampleSecrets: (ctx, limit) => sampleWebhookSecrets(ctx, limit)
})
