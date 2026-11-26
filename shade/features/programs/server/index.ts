/*
 * The programs part's front door (decision 0003): the client's programs (decision 0006 point 2), their declarations, approval
 * and tokens; starting and stopping them on the host, calling them (`callProgram`) and what they keep about people
 * (programs host plan step H5).
 */
export * from './programs.ts'
export { callProgram } from './calls.ts'
export { programHostState, programLogs, programMetrics, startProgram, stopProgram } from './host.ts'
