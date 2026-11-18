import { defineFeature } from '../../kernel/feature.ts'

// Money (decision 0055 point 7.2): plain arithmetic, no tables, nothing it needs but the kernel.
export default defineFeature({
  needs: [],
  tables: []
})
