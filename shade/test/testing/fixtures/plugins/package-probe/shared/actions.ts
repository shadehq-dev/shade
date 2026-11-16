/** Its one permission; the loader registers it (manifest `permissions`). */
export const ACTIONS = { 'dev-probe.read': [] } as const

declare module '@shadestack/plugin-sdk/shared' {
  interface ActionRegistry {
    'dev-probe.read': true
  }
}
