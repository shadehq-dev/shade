import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['email', 'privacy', 'retention'],
  tables: ['notifications', 'notificationMethodChoices']
})
