import type * as z from 'zod'
import { linesWith, registerCapability } from '../../../../kernel/modules/capabilities/index.ts'
import './bridge.ts'
import { ChannelsParamsSchema } from '../shared/capability.ts'

// The channels capability (decision 0013): channels registers the capability it gives. Each kind of message is a line
// of the consent: a new kind asks again. Trusted modules only.
type ChannelsParams = z.infer<typeof ChannelsParamsSchema>
registerCapability<ChannelsParams>({
  name: 'channels',
  feature: 'channels',
  untrusted: false,
  params: ChannelsParamsSchema,
  lines: linesWith('channels', params => Object.keys(params.kinds).sort()),
  canBeOptional: true,
  available: () => true
})
