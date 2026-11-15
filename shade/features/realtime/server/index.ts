/*
 * The realtime part's (decision 0049 point 9.1, was `live`) front door (decision 0004): realtime updates of plugins' route answers to the pages that keep them
 * (decision 0010 point 24), and two-way connections with visitors (decision 0011 point 21).
 */
export * from './updates.ts'
export * from './sockets.ts'
