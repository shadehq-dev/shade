/*
 * The notify part's front door (decision 0003): plugins tell people things, at once or at a set time (decision 0013
 * point 20), through notification methods each person chooses (decision 0002 point 9.6); email is the first.
 */
export * from './notify.ts'
// Its notification methods (decision 0002 point 9.6) and each person's own choice of them.
export { chooseNotificationMethods, notifyChoices, type NotificationMethodChoice } from './preferences.ts'
