import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['email', 'privacy', 'providers', 'retention'],
  tables: ['notifications', 'notificationMethodChoices']
})
