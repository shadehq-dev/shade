import { handleWithHono } from '../../app/instance'

/** /uploads/* — files of the local storage driver, served by the Hono app. */
export default defineEventHandler(handleWithHono)
