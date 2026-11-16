import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['entries', 'events', 'settings'],
  tables: ['publicPaths']
})
