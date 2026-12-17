import { registerNotifyBridge } from '../../../modules/packages/packages/server/index.ts'
import { cancelNotificationsUnder, notify } from './notify.ts'

/*
 * notify's bridge to the module manager (RS9g's inversion of the `packages -> notify` pair): the always-on packages
 * module sends a sandbox package's notifications to the admins and cancels a removed module's, and imports no
 * switched module — notify registers what it gives here at load, through the packages module's front door.
 */
registerNotifyBridge('notify', {
  notify: (ctx, input, options) => notify(ctx, input, options),
  cancelUnder: (ctx, key) => cancelNotificationsUnder(ctx, key)
})
