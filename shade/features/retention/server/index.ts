// Retention's front door for other parts' server code (decision 0048): each part registers how long it keeps its data.
export { registerRetention, type RetentionTarget } from './retention'
