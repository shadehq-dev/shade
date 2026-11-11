import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'email', 'limits', 'privacy', 'providers', 'retention', 'settings'],
  tables: ['errorLog', 'errorLogHours', 'permissionRefusals', 'pluginRefusals', 'securityAlerts']
})
