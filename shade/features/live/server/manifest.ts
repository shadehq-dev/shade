import * as z from 'zod'
import { linesWith, registerCapability } from '../../../kernel/plugins/capabilities/index.ts'

// The live capability (decision 0010 point 24): live registers the capability it gives (review foundation 3).
// Its lines are the routes with `live`: whoever may read such a route's answer hears when it changes. Untrusted plugins
// too (decision 0028): a live update says only "ask again", to pages that may already read the route.
registerCapability<Record<string, never>>({
  name: 'live',
  feature: 'live',
  allowedFor: 'both',
  params: z.strictObject({}),
  lines: linesWith('live'),
  canBeOptional: true,
  available: () => true
})
