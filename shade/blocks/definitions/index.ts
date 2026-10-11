import { column, columns } from './columns'
import { cta } from './cta'
import { faq } from './faq'
import { features } from './features'
import { grid } from './grid'
import { hero } from './hero'
import { richTextBlock } from './rich-text'
import { section } from './section'
import { spacer } from './spacer'

export { column, columns, cta, faq, features, grid, hero, richTextBlock, section, spacer }

/** Blocks that ship with SHADE, in picker order. Registered by the package entry. */
export const builtinBlocks = [hero, richTextBlock, cta, features, faq, section, columns, column, grid, spacer] as const
