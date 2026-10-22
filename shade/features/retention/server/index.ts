// Retention's front door for other parts' server code (decision 0004): each part registers how long it keeps its data.
export { registerRetention, retentionCutoff, type RetentionTarget } from './retention'
