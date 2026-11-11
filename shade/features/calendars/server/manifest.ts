import * as z from 'zod'
import { derivedLinesOf, registerCapability } from '../../../kernel/plugins/capabilities/index.ts'

// The calendars capability (decision 0010 point 8): ensureCalendar, updateCalendar, availableSlots, reserveSlot and
// cancelBooking, each on the plugin's own calendars only. Trusted plugins only.
registerCapability<Record<string, never>>({
  name: 'calendars',
  feature: 'calendars',
  allowedFor: 'trusted',
  params: z.strictObject({}),
  lines: plugin => derivedLinesOf(plugin, 'calendars'),
  canBeOptional: true,
  available: () => true
})
