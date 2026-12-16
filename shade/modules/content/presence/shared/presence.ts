/*
 * Who else has an entry open (decision 0014 point 11): what the entry editor and the API share. The server's side is
 * `server/presence.ts`.
 */

/** How often an open, visible editor says it is there. */
export const PRESENCE_HEARTBEAT_MS = 10_000

/** Another team member with the entry open. */
export interface PresentMember {
  id: string
  name: string
}
