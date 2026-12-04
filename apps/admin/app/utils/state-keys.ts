/**
 * The keys of the admin's shared state (`useState`), in one place so two composables never name the same state
 * differently (review API 5).
 */
export const STATE_KEYS = {
  /** The modules that are on, by name (useInstalledModuleSwitch); null until read. */
  installedModuleSwitch: 'plugin-switch',
  /** The switchable modules that are off, by name (useInstalledModuleSwitch); empty until read. */
  offModules: 'off-features',
  /** The server packages' admin screens (useModulePackages); null until read. */
  modulePackages: 'module-packages'
} as const
