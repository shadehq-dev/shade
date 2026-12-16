import { defineFeature } from '../../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'email', 'limits', 'privacy', 'retention', 'settings'],
  tables: ['errorLog', 'errorLogHours', 'permissionRefusals', 'moduleRefusals', 'securityAlertChecks', 'securityAlertRules', 'securityAlerts']
})
