import * as z from 'zod'
import { BlockId, BlockTree } from '../../../blocks'
import { Id } from '../../../kernel/common'
import { PublishedMedia } from '../../media/shared'
import { ClientCss, ThemeTokens } from '../../settings/shared'

/*
 * postMessage protocol between the admin's visual editor and the site's /preview iframe.
 *
 * Origin rules (both sides; never trust a message just because it has the right shape):
 * - **Sending**: always pass an explicit `targetOrigin` — the site origin from settings (admin → preview),
 *   the admin's origin from `SHADE_API_URL` (preview → admin). Never `'*'`.
 * - **Receiving in the admin**: accept only when `event.origin` equals the site origin **and**
 *   `event.source === iframe.contentWindow`.
 * - **Receiving in the preview**: accept only when `event.origin` equals the admin's origin **and**
 *   `event.source === window.parent`. Outside an iframe (`window.parent === window`) the bridge stays inert.
 * - Parse every message with the matching schema (`safeParse`) and drop anything that fails.
 * - The /preview response sends `Content-Security-Policy: frame-ancestors <admin origin>` so no other
 *   site can frame a draft.
 *
 * All messages carry `source: 'shade'` and the protocol `v`; bump `BRIDGE_PROTOCOL_VERSION` on
 * breaking changes and ignore mismatches.
 */

export const BRIDGE_PROTOCOL_VERSION = 1

const envelope = {
  source: z.literal('shade'),
  v: z.literal(BRIDGE_PROTOCOL_VERSION)
}

/** Where a block should go (mirrors `BlockPosition` in @shadestack/blocks). */
const Position = z.object({
  parentId: BlockId.nullable(),
  index: z.number().int().min(0)
})

/** Admin → preview. */
export const AdminToPreviewMessage = z.discriminatedUnion('type', [
  /** Highlight the selected block (`null` clears). */
  z.object({ ...envelope, type: z.literal('select'), id: BlockId.nullable() }),
  /** Hover outline mirrored from the outline panel. */
  z.object({ ...envelope, type: z.literal('hover'), id: BlockId.nullable() }),
  /**
   * The draft changed. The preview re-renders its `<main>` from this content (server-rendered fragment,
   * see the bridge script) without a full reload, keeping scroll position.
   * `media` carries resolved media added since the last full load.
   */
  z.object({
    ...envelope,
    type: z.literal('update'),
    content: BlockTree,
    media: z.record(Id, PublishedMedia).default({})
  }),
  /** Scroll-sync: bring a block into view (outline click). */
  z.object({ ...envelope, type: z.literal('scroll-to'), id: BlockId, behavior: z.enum(['smooth', 'instant']).default('smooth') }),
  /**
   * The theme editor's unsaved tokens: the preview applies them as CSS variables on top of the saved theme.
   * Validated with `ThemeTokens`, whose hex and font patterns keep the generated CSS injection-safe.
   */
  z.object({
    ...envelope,
    type: z.literal('theme'),
    theme: ThemeTokens,
    /** The theme's web fonts with their files' addresses, so fonts added since the page loaded show too. */
    fontFaces: z.array(z.object({ family: z.string().max(60), url: z.string().max(2000), weight: z.enum(['variable', 'normal', 'bold']), style: z.enum(['normal', 'italic']) })).max(12).optional()
  }),
  /**
   * The Theme screen's unsaved custom CSS (decision 0013; previewed, decision 14): the preview puts it where the
   * site's own custom CSS goes, last. Checked like saving it (`ClientCss`). An older bridge ignores it.
   */
  z.object({ ...envelope, type: z.literal('css'), css: ClientCss.shape.css }),
  /**
   * A renewed preview token (the link's lasts 10 minutes): the preview renders its next fragments with it, without
   * reloading. An older bridge ignores this message, so it needs no new protocol version.
   */
  z.object({ ...envelope, type: z.literal('token'), token: z.string().min(1).max(2000) }),
  /**
   * The header or footer editor's unsaved content (decision 0013): the preview re-renders its header and footer
   * from it (`POST /preview/layout`). An older bridge ignores it.
   */
  z.object({ ...envelope, type: z.literal('layout'), navigation: z.unknown().optional(), footer: z.unknown().optional() })
])
export type AdminToPreviewMessage = z.infer<typeof AdminToPreviewMessage>

/** Preview → admin. */
export const PreviewToAdminMessage = z.discriminatedUnion('type', [
  /** The bridge loaded and is listening. The admin re-sends selection and any unsaved content. */
  z.object({ ...envelope, type: z.literal('ready'), pageId: Id }),
  /** A block was clicked in the preview. */
  z.object({ ...envelope, type: z.literal('select'), id: BlockId }),
  z.object({ ...envelope, type: z.literal('hover'), id: BlockId.nullable() }),
  /** A block was dragged inside the preview (optional feature; the admin applies it with moveBlock). */
  z.object({ ...envelope, type: z.literal('reorder'), id: BlockId, position: Position }),
  /** Scroll-sync: the block currently at the top of the viewport. */
  z.object({ ...envelope, type: z.literal('scroll-sync'), id: BlockId.nullable() })
])
export type PreviewToAdminMessage = z.infer<typeof PreviewToAdminMessage>

/** Distributive helper: a message without the envelope fields, for senders. */
export type BridgePayload<M> = M extends unknown ? Omit<M, 'source' | 'v'> : never

/** Body of the site's `POST /preview/fragment` (the bridge sends it on every `update`). */
export const PreviewFragmentBody = z.object({
  token: z.string().min(1).max(2000),
  content: BlockTree,
  media: z.record(Id, PublishedMedia).default({})
})
export type PreviewFragmentBody = z.infer<typeof PreviewFragmentBody>
