import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'codes', 'consent', 'entries', 'errors', 'events', 'fields', 'media', 'paths', 'preview', 'providers', 'queue', 'retention', 'settings', 'team', 'webhooks'],
  tables: ['buildHookDeliveries', 'frontends', 'previewShares', 'purgeTargets', 'releaseEntries', 'releases', 'reviewRequests', 'scheduledPublications']
})
