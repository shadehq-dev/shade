import { defineFeature } from '../../kernel/feature.ts'

// The mailing lists (decisions 0010 point 31, 0055 point 7.12): plugins' bulk mail lists, keyed to contacts.
export default defineFeature({
  needs: ['contacts', 'email', 'privacy', 'retention', 'settings'],
  tables: ['mailingListSubscriptions']
})
