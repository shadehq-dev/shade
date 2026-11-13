# 0022 — What each editor role may change

**Status: Accepted** (29 October 2026). Built. The website editor plan's step C6 (roles and locks), reserved as old
0068 "What each editor role may change".

## Context
The editor plan names three roles (its rule 4): a **designer** changes everything, a **builder** builds pages from the
library's components and fills their slots, and a **content editor** changes texts, media and properties. Locks may be
set per node, per property and per component, and the API enforces them, not only the editor. The builders we looked at
offer "full access" or "content only", and nothing can lock a single part of a page.

What was there before C6:
- Every node may carry `locks: { structure, properties, styles }` ([0014](0014-pages-are-a-typed-node-tree.md)), stored
  with it, so a lock moves, copies and versions with the node. `validateTree` checked only their shape.
- Team roles are core's: `admin`, `editor`, `ai` and custom roles, whose actions `can()` checks
  ([0006](0006-accounts-roles-and-permissions.md)). Core never knows a plugin ([0007](0007-trusted-and-untrusted-plugins.md)).
- Raw HTML embeds already had a permission of their own, checked against the stored page when it is saved: someone
  without it keeps the embeds as they are (C5b; the website plugin's content check holds to `website.embeds.manage`).
- `diffTrees` compares two versions of a tree node by node, for reviews ([0012](0012-drafts-schedules-reviews-and-releases.md)).

Dimitri chose on 29 October 2026: the roles are the website plugin's actions, not team roles; admins and editors stay
designers; every component of the library is open to builders; the `styles` lock covers interactions. The AI's role
follows the editors', so its MCP tools keep working.

## Decision
1. **The roles are the tree owner's actions.** The plugin keeping the site has an action for a designer and one for a
   builder; whoever may save the entry without either is a content editor. The website plugin's are
   `website.pages.design` and `website.pages.build`, for its pages and its headers and footers. Custom roles combine
   the actions; core's team roles don't change.
2. **Admins, editors and the AI are designers** (Dimitri, 29 October 2026, for editors; the AI follows them): the
   website plugin grants editors and the `ai` role both actions, so nothing changes for an existing team or for the
   AI's MCP tools, which add, move and remove elements in drafts. Builders and content editors are custom roles. A data
   token that may write pages holds neither action (a token's grants are collection actions only), so it is a content
   editor.
3. **What each may change** (`@shadestack/tree`, `rights.ts`):
   - a **designer**: anything, locks included. A designer sets and lifts locks, so locks never stop one;
   - a **content editor**: the literal values of a text, an element's attributes, an instance's properties and an
     embed's HTML (who may change that is the embed permission's). Bindings, tags, classes, logic, structure and locks
     stay as they are;
   - a **builder**: what a content editor may, and adds, moves and removes component instances, fills their slots with
     instances and picks their variants. Whatever a builder adds is a component instance.
4. **Every component of the library is open to builders** (Dimitri, 29 October 2026): there is no list of approved
   components. A lock "per component" is a lock on an instance: its `props` or one property (`props.title`), its
   `variant`, or the instance kept in place.
5. **The locks bind builders and content editors.** `structure` keeps a node where it is with its lists as they are
   (it isn't moved, removed or duplicated, and nothing is added to or taken from it); `properties` keeps the fields it
   names (`attributes` covers `attributes.href`, `value` covers each language); `styles` keeps the node's classes, its
   own styles and its interactions (Dimitri, 29 October 2026: this answers [0015](0015-styles-and-interactions.md)'s
   open question; there is no separate interactions lock). The locks read are those of the stored version, so lifting a
   lock and changing what it kept in one save is refused.
6. **Enforced when saving, by the plugin.**
   - The website plugin's content check (`website:tree`, the json field's check core runs at every write,
     [0014](0014-pages-are-a-typed-node-tree.md) point 8) compares the tree with the stored version (`editProblems`
     against `stored()`, on `diffTrees`) when an entry is created, saved or restored, after `readTree`, for whoever
     isn't a designer, and refuses the save with VALIDATION and every problem. The admin, the API, MCP and plugins
     acting for someone are held to the same rules.
   - The website plugin's styles save refuses a change to the own styles of a node whose page's working copy holds a
     `styles` lock, for whoever isn't a designer (`assertStyleLocksKept`).
   - Interactions are kept beside the trees, not in them, and saving them (`saveTreeInteractions`,
     `plugins/website/server/interactions.ts`) is a designer's: it needs `website.styles.update` and, for a page or a
     header or footer, `website.pages.design` with the update action of its collection, for a component
     `website.components.manage`. Locks bind only builders and content editors, who can't save interactions at all, so
     the `styles` lock holds for interactions without a check of its own.
7. **The editor follows the role.** It shows the role of a builder or content editor, offers a builder only components
   and a content editor nothing to add, keeps fields read-only that the role or a lock keeps, refuses a change as it is
   made with what the save would say (`editProblems` against the saved page, each problem with a code for the admin's
   texts), and shows a lock in the structure panel. A designer sets the selected node's locks in Settings: keep in
   place, keep styles, and keep chosen settings.

## Rejected alternatives
- **Designer, builder and content editor as team roles in core.** Core would know website editing, against
  [0007](0007-trusted-and-untrusted-plugins.md), and a team member could hold only one of them.
- **Editors as builders or content editors by default.** It would change what existing teams may do; custom roles give
  the narrower roles to those who need them.
- **A list of components approved for builders.** One more thing for a designer to keep up to date, for little: a
  designer who doesn't want a component used removes it, and locks keep the parts of a page that matter.
- **Checking in the editor only.** The API, MCP and anyone with a token would get around it (editor plan rule 4).
- **Locks binding designers too, until lifted.** A designer may lift any lock anyway; the editor shows them instead.

## Threat model
| Threat | Defence | Proven by |
| --- | --- | --- |
| A content editor or builder changing structure, styles, logic or bindings through the API or MCP | The website plugin's content check compares every tree with the stored version when it is saved, created or restored, for whoever isn't a designer | `plugins/website/test/server/trees.test.ts`: "holds builders and content editors to their role and the locks, against what is stored, on headers and footers too"; `plugins/website/test/server/roles.test.ts`: "lets a content editor change texts but not what is on the page, and nobody past a lock but a designer" |
| Lifting a lock and changing what it kept in one save | The locks read are the stored version's; changing the locks is a designer's | `packages/tree/test/rights.test.ts`: "keeps locked fields and the locks themselves, even lifted in the same save" |
| A builder adding raw elements, or removing a designer's part with the component around it | A builder adds only component instances; a structure lock inside a removed component refuses the removal | `packages/tree/test/rights.test.ts`: "keeps elements and locked parts from a builder", "removes a component with what fills its slots, but not past a lock inside it" |
| A locked element's own styles changed through the styles save | The styles save compares the local styles of nodes with a `styles` lock with what is stored, for whoever isn't a designer | `plugins/website/test/server/styles.test.ts`: "keeps a breakpoint a header animation uses, and the styles of a header locked element" |
| A locked element's interactions changed by a builder or content editor | Saving interactions is a designer's (`website.pages.design` or `website.components.manage`, with `website.styles.update` and the collection's update action) | `plugins/website/test/server/interactions.test.ts`: "are checked against the draft tree and the styles, and are a designer's with the styles' permission", "need the update action of the collection of the page or header they belong to" |
| The editor letting someone build a page the save will refuse | The editor checks each change with the same `editProblems`, against the saved page | `plugins/website/e2e/editor-settings-and-styles.spec.ts`: "locks parts of a page as a designer, and holds a content editor to texts and to the locks (C6)" |

## Consequences
- A team can give client staff a custom role that changes only texts and media, or one that builds pages from the
  library, without them breaking the design.
- Restoring an old version is a change like any other: a content editor can't restore one that differs in structure.
- A content editor can't create a page with content in it; a builder or designer fills a new page.
- Interactions (C7) are kept by the `styles` lock: only designers save them, and locks never bind designers (point 6).

## Revisit when
- Teams ask for a list of components open to builders, or for builders to add plain elements.
- Locks are needed inside a component's own tree for those who change components.
- Someone who isn't a designer may save interactions: then saving them needs its own check of the `styles` lock.

## History
- 29 October 2026: accepted and built (C6).
- 29 October 2026: interactions built (C7); saving them is a designer's, so the `styles` lock covers them (point 6).
- 7 November 2026 (the website editor's engine moves out of core, step 2): the roles are enforced by the website
  plugin's own content check (points 1 and 6), no longer by core through the manifest's `treeRoles`, which is gone.
- 13 November 2026: statuses and paths checked against the code.
