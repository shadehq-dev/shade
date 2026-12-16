import { defineFeature } from '../../../kernel/feature.ts'

export default defineFeature({
  // RS9e: the pairs with business (codes), consent and webhooks are inverted — codes asks delivery where a link lands,
  // consent registers its site data, and the signing helpers are the kernel's post-webhook.ts.
  needs: ['audit', 'entries', 'errors', 'fields', 'media', 'paths', 'preview', 'retention', 'settings', 'team'],
  tables: ['buildHookDeliveries', 'frontends', 'previewShares', 'purgeTargets']
})
