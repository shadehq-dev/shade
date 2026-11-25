// Retention's front door for other parts' server code (decision 0004): each part registers how long it keeps its data.
export { registerCapabilityPurge, registerRetention, retentionDays } from './retention.ts'
