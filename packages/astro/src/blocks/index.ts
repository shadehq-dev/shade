// `@shadestack/astro/components`: SHADE's block components for Astro (decision 0017; in core until decision 0017).
import BlockRenderer from './BlockRenderer.astro'
import Image from '../site/Image.astro'

export { blockComponents, registerBlockComponents, type AstroComponent } from './components'
export { BlockRenderer, Image }
export { blockCode, type BlockCodeContext } from './code'
