import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['privacy', 'retention'],
  tables: ['pluginKvData']
})
