/**
 * The keys of the admin's shared state (`useState`), in one place so two composables never name the same state
 * differently (review API 5).
 */
export const STATE_KEYS = {
  /** The plugins that are on, by name (usePluginSwitch); null until read. */
  pluginSwitch: 'plugin-switch',
  /** The optional core features that are off, by name (usePluginSwitch); empty until read. */
  offFeatures: 'off-features',
  /** The server packages' admin screens (usePluginPackages); null until read. */
  pluginPackages: 'plugin-packages'
} as const
