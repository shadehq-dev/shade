import type * as z from 'zod'
import { linesWith, registerCapability } from '../../../kernel/plugins/capabilities/index.ts'
import { WebhooksParamsSchema } from '../shared/capability.ts'
// Events between plugins (decision 0010 point 27): the manifest part `on` and the `events` capability.
import './events.ts'

// The webhooks capability (decision 0010 point 20): webhooks registers the capability it gives (review foundation 3).
type WebhooksParams = z.infer<typeof WebhooksParamsSchema>
registerCapability<WebhooksParams>({
  name: 'webhooks',
  feature: 'webhooks',
  allowedFor: 'trusted',
  params: WebhooksParamsSchema,
  // Each event is a line: a new event asks again.
  lines: linesWith('webhooks', params => Object.keys(params.events).map(event => `event ${event}`)),
  words: params => Object.keys(params.events),
  canBeOptional: true,
  available: () => true,
  wider: (prev, next) => Object.keys(next.events).filter(event => !(event in prev.events)).map(event => `sends ${event}`)
})
