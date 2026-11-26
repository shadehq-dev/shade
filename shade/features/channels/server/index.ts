/*
 * The channels part's front door (decision 0003): the team's chats (decision 0013), the kinds of message plugins send
 * there, and the delivery log.
 */
export * from './channels.ts'
// Rotating APP_SECRET (decision 0007 point 12): the channels' secrets counted and sealed again.
export { countOldChannelSecrets, resealChannelSecrets } from './secrets-rotation.ts'
