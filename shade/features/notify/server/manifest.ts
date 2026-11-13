import type * as z from 'zod'
import { linesWith, registerCapability } from '../../../kernel/plugins/capabilities/index.ts'
import { NotifyParamsSchema } from '../shared/capability.ts'

// The notify capability (decision 0010 point 25): notify registers the capability it gives (review foundation 3).
// Untrusted plugins too (decision 0008 point 12), to the instance's admins only: the sandbox's bridge has no other call.
type NotifyParams = z.infer<typeof NotifyParamsSchema>
registerCapability<NotifyParams>({
  name: 'notify',
  feature: 'notify',
  allowedFor: 'both',
  params: NotifyParamsSchema,
  lines: linesWith('notify', params => params.channels),
  canBeOptional: true,
  available: () => true
})
