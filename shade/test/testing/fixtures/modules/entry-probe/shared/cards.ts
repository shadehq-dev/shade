/** A card of the fixture's json fields (`entry-probe:card`): a label, a size from 1 to 3 and maybe a picture. */
export interface ProbeCard {
  label: string
  size: number
  image?: { mediaId: string }
}
