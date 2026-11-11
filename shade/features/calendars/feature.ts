import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  optional: true,
  needs: ['audit', 'settings'],
  tables: ['calendarBookings', 'calendars']
})
