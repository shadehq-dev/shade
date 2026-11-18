import { defineFeature } from '../../kernel/feature.ts'

// Fiscal records (decision 0055 point 7.9): documents the law keeps, numbered by numbering, kept until their end date.
export default defineFeature({
  needs: ['contacts', 'numbering', 'privacy', 'retention', 'settings'],
  tables: ['fiscalRecords'],
  // Plugins' tables refer to the record they issued (`fiscalRecordReference`).
  referenceable: ['fiscalRecords']
})
