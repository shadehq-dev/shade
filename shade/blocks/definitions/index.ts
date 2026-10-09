import { cards } from './cards'
import { column, columns } from './columns'
import { cta } from './cta'
import { faq } from './faq'
import { features } from './features'
import { grid } from './grid'
import { hero } from './hero'
import { list } from './list'
import { richTextBlock } from './rich-text'
import { search } from './search'
import { section } from './section'
import { spacer } from './spacer'

export { cards, column, columns, cta, faq, features, grid, hero, list, richTextBlock, search, section, spacer }

/** Blocks that ship with SHADE, in picker order. Registered by the package entry. */
export const builtinBlocks = [hero, richTextBlock, cta, features, faq, search, section, columns, column, grid, list, cards, spacer] as const
