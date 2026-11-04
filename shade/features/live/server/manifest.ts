import * as z from 'zod'
import { linesWith, registerCapability } from '../../../kernel/plugins/capabilities'

// The live capability (decision 0010 point 24): live registers the capability it gives (review foundation 3).
// Its lines are the routes with `live`: whoever may read such a route's answer hears when it changes.
registerCapability<Record<string, never>>({
  name: 'live',
  allowedFor: 'trusted',
  params: z.strictObject({}),
  lines: linesWith('live'),
  canBeOptional: true,
  available: () => true
})
