import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['email', 'privacy', 'providers', 'queue', 'retention'],
  tables: ['notifications', 'notificationMethodChoices']
})
