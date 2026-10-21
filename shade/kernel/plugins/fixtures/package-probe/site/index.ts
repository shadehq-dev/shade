// The site part: the block's component, compiled with the site (roadmap 15.3).
import Hello from './Hello.astro'
import { helloBlock } from '../shared/block'

export const components = {
  'dev-probe.hello': Hello
}

export const blocks = [helloBlock]
