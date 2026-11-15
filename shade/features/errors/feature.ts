import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'email', 'limits', 'privacy', 'retention', 'settings'],
  tables: ['alertChecks', 'alertRules', 'errorLog', 'errorLogHours', 'permissionRefusals', 'pluginRefusals', 'securityAlerts']
})
