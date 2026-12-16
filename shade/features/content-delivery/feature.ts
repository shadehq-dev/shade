import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'codes', 'consent', 'entries', 'errors', 'fields', 'media', 'paths', 'preview', 'retention', 'settings', 'team', 'webhooks'],
  tables: ['buildHookDeliveries', 'frontends', 'previewShares', 'purgeTargets']
})
