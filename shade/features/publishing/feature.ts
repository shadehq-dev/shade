import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'consent', 'entries', 'errors', 'fields', 'media', 'paths', 'preview', 'providers', 'queue', 'settings', 'team', 'webhooks'],
  tables: ['frontends', 'previewShares', 'purgeTargets', 'releaseItems', 'releases', 'reviewRequests', 'scheduledPublications']
})
