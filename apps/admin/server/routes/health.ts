import { handleWithHono } from '../app/instance'

/** Liveness probe for Docker/Coolify. Does not touch the database. */
export default defineEventHandler(handleWithHono)
