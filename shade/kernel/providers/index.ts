// The provider registry's front door for other parts' server code (decisions 0003 and 0013): which providers are
// set up and which modules need them, and the store of their settings.
export { listProviders, missingDependencies, neededBy, readModulesOnWith, readyProviders, registerProviderSetup, providerStatus, withProviderLock } from './registry.ts'
// A key derived from the vault and kept sealed in one settings row.
export { derivedKey, storedDerivedKey } from './derived-key.ts'
export { lockProviderSettings, readProviderSecrets, readProviderSettings, readCoreSettings, writeProviderSettings, writeCoreSettings } from './settings.ts'
// Rotating APP_SECRET (decision 0007 point 12): the providers' secrets counted and sealed again.
export { countOldProviderSecrets, resealProviderSecrets, sampleProviderSecrets } from './secrets-rotation.ts'
