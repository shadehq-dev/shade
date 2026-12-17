import { defineFeature } from '../../../kernel/feature.ts'

// Tax (decision 0002 point 21.6): VAT categories and rates, the business's own rates, VIES and the One-Stop-Shop report.
export default defineFeature({
  needs: ['country', 'money', 'locations', 'settings'],
  tables: ['vatRates', 'taxSettings']
})
