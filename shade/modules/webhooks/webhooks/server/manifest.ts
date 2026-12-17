import type * as z from 'zod'
import { linesWith, registerCapability } from '../../../../kernel/modules/capabilities/index.ts'
import './bridge.ts'
import { WebhooksParamsSchema } from '../shared/capability.ts'

// The webhooks capability (decision 0013 point 16): webhooks registers the capability it gives.
type WebhooksParams = z.infer<typeof WebhooksParamsSchema>
registerCapability<WebhooksParams>({
  name: 'webhooks',
  feature: 'webhooks',
  untrusted: false,
  params: WebhooksParamsSchema,
  // Each event the module `emits` with an external view is a line (`emits` gives them): a new event asks again.
  lines: linesWith('webhooks'),
  canBeOptional: true,
  available: () => true
})
