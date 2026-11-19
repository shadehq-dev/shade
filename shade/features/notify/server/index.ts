/*
 * The notify part's front door (decision 0004): plugins tell people things, at once or at a set time (decision 0010
 * point 25), through notification methods each person chooses (decision 0049 point 9.6); email is the first.
 */
export * from './notify.ts'
// Its notification methods (decision 0049 point 9.6) and each person's own choice of them.
export { isMethodReady, notificationMethodNames, registerNotificationMethod, type NotificationMethod } from './methods.ts'
export { chooseNotificationMethods, notifyChoices, type NotificationMethodChoice } from './preferences.ts'
