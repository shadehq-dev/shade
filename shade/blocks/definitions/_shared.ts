import { ImageValue, LinkValue, RichTextValue } from '../../features/entries/shared/values'
import * as z from 'zod'

/** Shared prop building blocks so definitions stay consistent. */
export const shortText = (max = 120) => z.string().trim().max(max)
export const requiredText = (max = 120) => z.string().trim().min(1, 'Required').max(max)
export const optionalLink = LinkValue.nullable()
export const optionalImage = ImageValue.nullable()
export const richText = RichTextValue

/** Iconify icon name limited to the Lucide set the site ships. */
export const iconName = z.string().regex(/^i-lucide-[a-z0-9-]+$/).nullable()
