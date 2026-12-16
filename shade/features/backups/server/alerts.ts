import { registerAlertRule } from '../../../modules/errors/errors/server/index.ts'

// Raised by the backups' check on the worker (`checkBackups`, `raiseAlert`): only it knows whether backups are on and
// how long ago the last good one was.
registerAlertRule({
  name: 'backups',
  mode: 'raised',
  title: { en: 'Backups are not running', nl: 'Er worden geen back-ups gemaakt' },
  help: {
    en: 'No backup succeeded in the last 26 hours. The error log says why the last one failed.',
    nl: 'In de afgelopen 26 uur is geen back-up gelukt. De fouten zeggen waarom de laatste mislukte.'
  }
})
