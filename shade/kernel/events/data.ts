import { kernelData } from '../data/module-data.ts'

/** The kernel's way to the events' rows (decision 0019 point 8.1): `db(ctx)` runs the statements as the kernel. */
export const { db, own } = kernelData
