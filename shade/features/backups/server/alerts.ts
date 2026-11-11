import { registerAlertRule } from '../../errors/server/index.ts'

// Raised by the backups' check on the worker (`checkBackups`, `raiseAlert`): only it knows whether backups are on and
// how long ago the last good one was.
registerAlertRule('backups', async () => null)
