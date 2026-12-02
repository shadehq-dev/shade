import { registerAlertRule } from '../../errors/server/index.ts'

// Raised by the features' health round on the worker (`raiseAlert`, decision 0003 point 20.6): an switchable module it paused, or a required one that keeps failing.
registerAlertRule({
  name: 'feature-health',
  mode: 'raised',
  title: { en: 'A feature needs attention', nl: 'Een onderdeel vraagt aandacht' },
  help: {
    en: 'An switchable module was paused after repeated failures (its background work stopped and its addresses answer "try again later"), or a feature SHADE needs has kept failing for 10 minutes. Resume a paused feature under Settings, Modules.',
    nl: 'Een optioneel onderdeel is gepauzeerd na herhaalde fouten (het achtergrondwerk stopte en de adressen antwoorden "probeer het later opnieuw"), of een onderdeel dat SHADE nodig heeft faalt al 10 minuten. Hervat een gepauzeerd onderdeel onder Instellingen, Onderdelen.'
  }
})
