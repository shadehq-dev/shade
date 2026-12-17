import type * as z from 'zod'
import { linesWith, registerCapability } from '../../../../kernel/modules/capabilities/index.ts'
import './bridge.ts'
import { NotifyParamsSchema } from '../shared/capability.ts'

// The notify capability (decision 0013 point 20): notify registers the capability it gives (review foundation 3).
// Untrusted modules too (decision 0011 point 21), to the instance's admins only: the sandbox's bridge has no other call.
type NotifyParams = z.infer<typeof NotifyParamsSchema>
registerCapability<NotifyParams>({
  name: 'notify',
  feature: 'notify',
  untrusted: true,
  params: NotifyParamsSchema,
  lines: linesWith('notify', params => params.methods),
  canBeOptional: true,
  available: () => true
})
