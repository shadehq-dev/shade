import { column, columns } from './columns'
import { cta } from './cta'
import { faq } from './faq'
import { features } from './features'
import { grid } from './grid'
import { hero } from './hero'
import { list } from './list'
import { richTextBlock } from './rich-text'
import { section } from './section'
import { spacer } from './spacer'

export { column, columns, cta, faq, features, grid, hero, list, richTextBlock, section, spacer }

/** Blocks that ship with SHADE, in picker order. Registered by the package entry. */
export const builtinBlocks = [hero, richTextBlock, cta, features, faq, section, columns, column, grid, list, spacer] as const
