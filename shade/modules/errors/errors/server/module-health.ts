import { setModuleFaultPorts } from '../../../../kernel/modules/fault-boundary.ts'
import { raiseAlert, registerAlertRule } from './alerts.ts'
import { partErrorHours } from './errors.ts'
import { own } from './data.ts'

/*
 * What the kernel's fault boundary (`kernel/modules/fault-boundary.ts`, decision 0003 point 20.6) asks of the error log,
 * set when this part loads (decision 0019 point 1.3: the kernel names no module): each part's errors per hour, and the
 * `module-health` alert, raised for a switchable module it paused, or one without a switch that keeps failing.
 */
registerAlertRule({
  name: 'module-health',
  mode: 'raised',
  title: { en: 'A module needs attention', nl: 'Een module vraagt aandacht' },
  help: {
    en: 'A switchable module was paused after repeated failures (its background work stopped and its addresses answer "try again later"), or a module SHADE needs has kept failing for 10 minutes. Resume a paused module under Settings, Modules.',
    nl: 'Een module met een schakelaar is gepauzeerd na herhaalde fouten (het achtergrondwerk stopte en de adressen antwoorden "probeer het later opnieuw"), of een module die SHADE nodig heeft faalt al 10 minuten. Hervat een gepauzeerde module onder Instellingen, Modules.'
  }
})

/** Gives the fault boundary this part's answers; done once when the part loads. */
export function setModuleFaults(): void {
  setModuleFaultPorts({
    errorHours: own(partErrorHours),
    alert: async (ctx, finding, now) => {
      await raiseAlert(ctx, 'module-health', { ...finding, actorIds: [] }, now)
    }
  })
}

setModuleFaults()
