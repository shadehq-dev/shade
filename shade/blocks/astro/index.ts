// Astro entry of @shadecms/blocks: import only from Astro projects (the site), never from the CMS.
import BlockRenderer from './BlockRenderer.astro'
import Image from '../../features/media/site/Image.astro'

export { blockComponents, registerBlockComponents, type AstroComponent } from './components'
export { BlockRenderer, Image }
