import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  optional: true,
  needs: ['email', 'privacy', 'providers', 'queue', 'retention'],
  tables: ['notifications', 'notificationMethodChoices']
})
