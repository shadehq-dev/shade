/*
 * The programs part's front door (decision 0004): the client's programs (decision 0002 point 14), their declarations, approval
 * and tokens; starting and stopping them on the host, calling them (`callProgram`) and what they keep about people
 * (shade-services plan step H5).
 */
export * from './programs.ts'
export { callProgram } from './calls.ts'
export { programHostState, programLogs, programMetrics, startProgram, stopProgram } from './host.ts'
