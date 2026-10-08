import type { AiChange, AiChangeQuery, PageVersion } from '../../pages/shared/pages'
import type { Paginated } from '../../../platform/common'
import type { ServiceContext } from '../../../platform/context'

/**
 * Page versions authored through MCP, newest first.
 * - Permission: `pages.read`.
 * - "AI-authored" = the version's author has role `ai` (join users), or — more precise — an audit
 *   entry with `via = 'mcp'` and `meta.versionId` = the version (saveDraft records it for mcp).
 * - Filters: `pageId`, `pendingOnly` (version is the page's latest_version_id). Paginate.
 * - `previousVersionId`: the page's version immediately before this one by created_at.
 */
export async function listAiChanges(_ctx: ServiceContext, _query: AiChangeQuery): Promise<Paginated<AiChange>> {
  // TODO(06-mcp)
  throw new Error('Not implemented')
}

/**
 * Undoes an AI change by restoring the version before it (`restorePageVersion` with the page's
 * current latest version as baseVersionId), so the revert is itself a new, auditable version.
 * - Permission: `pages.update`. The actor must not be an ai user (FORBIDDEN): AI cannot revert review decisions.
 * - VALIDATION when the change has no previous version (AI-created page: delete the page instead).
 */
export async function revertAiChange(_ctx: ServiceContext, _versionId: string): Promise<PageVersion> {
  // TODO(06-mcp)
  throw new Error('Not implemented')
}
