import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'email', 'limits', 'privacy', 'retention', 'settings'],
  tables: ['errorLog', 'errorLogHours', 'permissionRefusals', 'pluginRefusals', 'securityAlertChecks', 'securityAlertRules', 'securityAlerts']
})
