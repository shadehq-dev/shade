import { audited, line, moduleRefusalSurges, registerAlertRule } from '../../../modules/errors/errors/server/index.ts'
import { own } from './data.ts'

// The alert rules about modules (decision 0018; review foundation 9): read from the module manager's audit entries.

// An approval or a revocation too (decision 0011 point 6): trusting code without a signature, or taking that back.
registerAlertRule({
  name: 'packages',
  mode: 'checked',
  title: { en: 'A plugin installed, approved, revoked or stopped', nl: 'Een plugin geïnstalleerd, goedgekeurd, ingetrokken of gestopt' },
  help: {
    en: 'A plugin was installed, or an untrusted plugin was stopped over its limits.',
    nl: 'Een plugin is geïnstalleerd, of een niet-vertrouwde plugin is gestopt omdat hij over zijn limieten ging.'
  },
  check: audited({ action: ['packages.install', 'packages.limit', 'packages.approve', 'packages.revoke'] })
})

// Raised by the modules' health checks on the worker (`raiseAlert`), which know how long a module has been unhealthy.
registerAlertRule({
  name: 'package-health',
  mode: 'raised',
  title: { en: 'A plugin needs attention', nl: 'Een plugin vraagt aandacht' },
  help: {
    en: 'A plugin has needed attention for 10 minutes: a process that stopped, a schedule whose last run failed, many errors, or its own check. See the plugin on the Modules page.',
    nl: 'Een plugin vraagt al 10 minuten aandacht: een proces dat stopte, een planning waarvan de laatste keer mislukte, veel fouten, of zijn eigen controle. Bekijk de plugin op de pagina Modules.'
  }
})

/**
 * Permission refusals of one module acting as itself within an hour that make a surge (decision 0011): a module that
 * keeps trying what its `uses` leave out is broken, or is being pushed (anyone can call its public routes).
 */
export const PLUGIN_REFUSAL_SURGE = 10

// Counted by the module's name: a module's actor is no account (decision 0011).
registerAlertRule({
  name: 'package-refusals',
  mode: 'checked',
  title: { en: 'Many refused actions by one plugin', nl: 'Veel geweigerde acties door één plugin' },
  help: {
    en: 'A plugin acting on its own was refused 10 or more actions within an hour: actions its consent did not give it.',
    nl: 'Een plugin die zelfstandig werkt kreeg binnen een uur 10 of meer acties geweigerd: acties die zijn toestemming hem niet gaf.'
  },
  check: own(async (db, since, now) => {
    const rows = await moduleRefusalSurges({ db }, since, now, PLUGIN_REFUSAL_SURGE)
    if (!rows.length) return null
    return {
      count: rows.length,
      items: rows.map(row => line(`${row.count} refused actions this hour by the plugin ${row.plugin} acting as itself, the last one ${row.lastAction}`)),
      actorIds: []
    }
  })
})
