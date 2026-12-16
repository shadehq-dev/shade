import { defineFeature } from '../../../kernel/feature.ts'

export default defineFeature({
  needs: ['entries', 'settings'],
  tables: ['publicPaths']
})
