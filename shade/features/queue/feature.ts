import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['retention'],
  tables: ['queueOutbox']
})
