import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  optional: true,
  needs: ['limits', 'retention'],
  tables: ['pluginFileData']
})
