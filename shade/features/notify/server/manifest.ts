import type * as z from 'zod'
import { linesWith, registerCapability } from '../../../kernel/plugins/capabilities'
import { NotifyParamsSchema } from '../shared/capability'

// The notify capability (decision 0010 point 25): notify registers the capability it gives (review foundation 3).
type NotifyParams = z.infer<typeof NotifyParamsSchema>
registerCapability<NotifyParams>({
  name: 'notify',
  allowedFor: 'trusted',
  params: NotifyParamsSchema,
  lines: linesWith('notify', params => params.channels),
  canBeOptional: true,
  available: () => true
})
