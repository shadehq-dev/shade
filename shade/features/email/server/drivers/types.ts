import type { EmailMessage } from '../../shared/email'

/** Sends one message with the From already decided. Throws with a readable message when delivery fails. */
export interface EmailDriver {
  send(message: EmailMessage & { from: { name: string, address: string } }): Promise<void>
}
