import { defineFeature } from '../../kernel/feature.ts'

// Tax (decision 0055 point 7.6): VAT categories and rates, the business's own rates, VIES and the One-Stop-Shop report.
export default defineFeature({
  needs: ['money', 'locations', 'audit', 'settings'],
  tables: ['vatRates', 'taxSettings']
})
