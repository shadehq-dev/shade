import { accountBlock } from './account'
import { cards } from './cards'
import { downloadBlock } from './download'
import { column, columns } from './columns'
import { cta } from './cta'
import { faq } from './faq'
import { formBlock } from './form'
import { features } from './features'
import { grid } from './grid'
import { hero } from './hero'
import { list } from './list'
import { richTextBlock } from './rich-text'
import { search } from './search'
import { section } from './section'
import { spacer } from './spacer'
import { languageSwitcher } from './language-switcher'

export { accountBlock, cards, downloadBlock, column, columns, cta, faq, formBlock, features, grid, hero, languageSwitcher, list, richTextBlock, search, section, spacer }

/** Blocks that ship with SHADE, in picker order. Registered by the package entry. */
export const builtinBlocks = [hero, richTextBlock, cta, features, faq, formBlock, search, section, columns, column, grid, list, cards, downloadBlock, accountBlock, languageSwitcher, spacer] as const
