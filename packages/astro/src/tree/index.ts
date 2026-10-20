// `@shadestack/astro/tree`: the new website editor's pages in Astro (decision 0017), on `@shadestack/render`.
import ShadeHead from './ShadeHead.astro'
import ShadeTree from './ShadeTree.astro'

export { ShadeHead, ShadeTree }
export { applyCacheHeaders, type AstroResponseContext } from './cache'
export { visitorProjection, VISITOR_FIELDS, type VisitorApi } from './visitor'
