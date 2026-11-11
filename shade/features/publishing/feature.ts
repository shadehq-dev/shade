import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'consent', 'entries', 'errors', 'fields', 'media', 'paths', 'preview', 'providers', 'settings', 'team'],
  tables: ['frontends', 'releaseItems', 'releases', 'reviewRequests', 'scheduledPublications']
})
