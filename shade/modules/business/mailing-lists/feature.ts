import { defineFeature } from '../../../kernel/feature.ts'

// The mailing lists (decisions 0013 point 24, 0002 point 21.12): modules' bulk mail lists, keyed to contacts.
export default defineFeature({
  needs: ['contacts', 'email', 'privacy', 'retention', 'settings'],
  tables: ['mailingListSubscriptions']
})
