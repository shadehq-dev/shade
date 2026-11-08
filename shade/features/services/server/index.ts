/*
 * The services part's front door (decision 0004): the client's services (decision 0024), their declarations, approval
 * and tokens; starting and stopping them on the host, calling them (`callService`) and what they keep about people
 * (shade-services plan step H5).
 */
export * from './services'
export { callService } from './calls'
export { serviceHostState, serviceLogs, serviceMetrics, startService, stopService } from './host'
export * from './services.sql'
