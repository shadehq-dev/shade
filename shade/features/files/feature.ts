import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['limits', 'retention'],
  tables: ['moduleFileData']
})
