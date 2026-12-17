import { defineFeature } from '../../../kernel/feature.ts'

// Money (decision 0002 point 21.2): plain arithmetic, no tables, nothing it needs but the kernel.
export default defineFeature({
  needs: [],
  tables: []
})
