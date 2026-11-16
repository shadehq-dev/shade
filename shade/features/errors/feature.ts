import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'email', 'events', 'limits', 'privacy', 'retention', 'settings'],
  tables: ['errorLog', 'errorLogHours', 'permissionRefusals', 'pluginRefusals', 'securityAlertChecks', 'securityAlertRules', 'securityAlerts']
})
