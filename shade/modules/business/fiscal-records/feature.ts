import { defineFeature } from '../../../kernel/feature.ts'

// Fiscal records (decision 0002 point 21.9): documents the law keeps, numbered by numbering, kept until their end date.
export default defineFeature({
  needs: ['contacts', 'country', 'numbering', 'privacy', 'retention', 'settings', 'entries'],
  tables: ['fiscalRecords'],
  // Modules' tables refer to the record they issued (`fiscalRecordReference`).
  referenceable: ['fiscalRecords']
})
