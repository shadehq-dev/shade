// The plugin manager's front door for other parts' server code (decision 0004). Grows as parts need more of it.
export { settingsSchema } from './settings-schema.ts'
// What an instance's export holds of each plugin by default (decision 0044 point 4).
export { exportedPlugins, pluginOwnedRows, pluginSettingsWithoutSecrets, pluginTables, type ExportedPlugin } from './export-data.ts'
