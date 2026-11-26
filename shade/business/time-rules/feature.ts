import { defineFeature } from '../../kernel/feature.ts'

// Time rules (decision 0002 point 21.4): a plugin's named rules for when something is open, in the site's time zone.
export default defineFeature({
  needs: ['audit', 'settings'],
  tables: ['timeRules']
})
