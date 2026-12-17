import { defineFeature } from '../../../kernel/feature.ts'

export default defineFeature({
  needs: ['settings'],
  tables: ['numberSeries']
})
