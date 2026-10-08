import { footerCollection, navigationCollection } from './layout'
import { pagesCollection } from './pages'

export { footerCollection, navigationCollection, pagesCollection }

/** Collections every instance has. Their tables are part of the generated schema like any other. */
export const builtinCollections = [pagesCollection, navigationCollection, footerCollection] as const
