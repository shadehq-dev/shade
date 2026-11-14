import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'consent', 'entries', 'errors', 'fields', 'media', 'paths', 'preview', 'providers', 'queue', 'settings', 'team', 'webhooks'],
  tables: ['frontends', 'purgeTargets', 'releaseItems', 'releases', 'reviewRequests', 'scheduledPublications']
})
