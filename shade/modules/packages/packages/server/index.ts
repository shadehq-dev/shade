// The module manager's front door for other parts' server code (decision 0003). Grows as parts need more of it.
export { settingsSchema } from './settings-schema.ts'
// What an instance's export holds of each module by default (decision 0007 point 11.4).
export { exportedModules, moduleOwnedRows, moduleSettingsWithoutSecrets, moduleTables, type ExportedModule } from './export-data.ts'
// Rotating APP_SECRET (decision 0007 point 12): `rotate-secrets` and the admin's status.
// What a content export's import saves of each module (decision 0007 point 11.12).
export { updateModuleSettings } from './modules.ts'
// The installed and staged packages as the update preview's plan needs them (decision 0004 point 6, batches UP1 and UP2).
export { installedPackagesForPlan, stagedPackagesForPlan } from './packages.ts'
// The switched capability parts' bridges (RS9g): kv, notify, realtime, channels and webhooks register theirs here at
// load, so this always-on module imports no switched one (the `packages` pairs leave `ALWAYS_NEEDS_SWITCHED`).
export {
  kvBridge, notifyBridge, realtimeBridge, secretsBridge, webhooksBridge,
  registerKvBridge, registerNotifyBridge, registerRealtimeBridge, registerSecretsBridge, registerWebhooksBridge,
  type BridgeKvValue, type BridgeModuleKv, type KvBridge, type KvRow, type NotifyBridge, type RealtimeBridge, type SecretsBridge, type WebhooksBridge
} from './capability-bridges.ts'
