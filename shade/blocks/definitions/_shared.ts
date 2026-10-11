import { ImageValue, LinkValue, RichTextValue } from '../../features/entries/shared/values'
import * as z from 'zod'

/** Shared prop building blocks so definitions stay consistent. */
export const shortText = (max = 120) => z.string().trim().max(max)
export const requiredText = (max = 120) => z.string().trim().min(1, 'Required').max(max)
export const optionalLink = LinkValue.nullable()
export const optionalImage = ImageValue.nullable()
export const richText = RichTextValue

/**
 * Id of an item in a block's repeater prop. Translations of the item's text attach to it, so they stay with the item
 * when items move (decision 0015). Assigned by `withItemIds` when an item is added; optional for older content.
 */
export const itemId = z.string().min(1).max(64).regex(/^[\w-]+$/).optional()

/** Iconify icon name limited to the Lucide set the site ships. */
export const iconName = z.string().regex(/^i-lucide-[a-z0-9-]+$/).nullable()
