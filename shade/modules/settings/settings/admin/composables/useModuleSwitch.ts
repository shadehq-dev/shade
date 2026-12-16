import { setModuleSwitch } from '../../../../../kernel/module-switch.ts'

/**
 * Which switchable modules are off, in the admin (decision 0003 point 20.5): their sidebar entries and screens are
 * hidden, and `useCan` refuses what they do. `set` takes the features that are off, from the module switch's load
 * (`useModuleSwitch`) or from Settings' module switches after a switch; the server enforces the same on every request.
 */
export function useModuleSwitch() {
  const offModules = useState<string[]>(STATE_KEYS.offModules, () => [])

  function set(off: readonly string[]): void {
    setModuleSwitch(off)
    offModules.value = [...off]
  }

  return { offModules, set }
}
