/*
 * What a part may hold of a person's address (review foundation 10), as SQL over a jsonb column. The walk itself is the
 * kernel's (`kernel/mentions.ts`), so the kernel's own tables can be searched too; privacy re-exports it for the parts.
 */
export { mentionsAddress, walkFor } from '../../../kernel/mentions.ts'
