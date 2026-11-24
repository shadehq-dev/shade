// The plugin manager's front door for other parts' server code (decision 0004). Grows as parts need more of it.
export { settingsSchema } from './settings-schema.ts'
// What an instance's export holds of each plugin by default (decision 0003 point 11.4).
export { exportedPlugins, pluginOwnedRows, pluginSettingsWithoutSecrets, pluginTables, type ExportedPlugin } from './export-data.ts'
// Rotating APP_SECRET (decision 0003 point 12): `rotate-secrets` and the admin's status.
export { rotateSecrets, secretsRotationStatus, RESEAL_BATCH_SIZE, type RotateSecretsOptions, type RotateSecretsResult } from './secrets-rotation.ts'
// What a content export's import saves of each plugin (decision 0003 point 11.12).
export { updatePluginSettings } from './plugins.ts'
// The installed and staged packages as the update preview's plan needs them (decision 0002 point 6, batches UP1 and UP2).
export { installedPackagesForPlan, stagedPackagesForPlan } from './packages.ts'
