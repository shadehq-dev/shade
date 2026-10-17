# 0051 — "Who uses this?" answered by the parts that know

**Status: Accepted** (October 2026). Step 7 of the layer plan (`docs/layer-plan-2026-10-17.md`), which the plan
named as needing a decision.

## Context
Some parts low on the layer map (decision 0048) have to know what refers to their data:
- media lists where an item is used (the Media screen's "Used in", refusing to delete an item that is used);
- settings refuses to change the default language once there is content, since every stored text is in it.

The answers live higher up: entries knows every collection's tables and which columns hold media. Media and settings
imported entries for them, against the map (foundation may not use content). A third case, the users part checking
that a data token's collections exist, also imported entries.

## Decision
1. **A registry in foundation, `references`** (`shade/features/references`). It holds questions, not data:
   `findMediaUsers(db, mediaId)` and `hasContent(db)`. A part that can answer registers its answer when it loads
   (`registerMediaUsers`, `registerContentCheck`, by name); the asking part reads every answer without knowing who
   gave it. Registering a name again replaces it.
2. **Entries answers for every collection**, plugins' collections included, so plugins register nothing for their
   collections. A plugin that keeps media ids elsewhere (in its own tables) may register its own answer.
3. **A data token's collections are those with collection actions** (`collections.<slug>.read` in the permission
   registry, which every registered collection gets): the users part asks platform, which it may use, instead of the
   content engine. It is what the token's grants are checked against anyway.

## Consequences
- What was a compile error becomes a missing registration: `references.test.ts` checks that loading SHADE
  (`exports/core.ts`) registers the entries part's answers. Tests that call media or settings directly load entries,
  as the API does.
- The media service's re-export of `findMediaReferences` (the blocks field's scanner) moved to `exports/core.ts`.
- The pattern is the one address sources (`paths`), save and publish checks and plugin slots already follow: a lower
  part asks, a higher part registers.
