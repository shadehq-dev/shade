# MCP: connecting an AI assistant

SHADE exposes a small, fixed set of tools over the [Model Context Protocol](https://modelcontextprotocol.io)
so an AI assistant can help write and restructure content. The AI always works as an **AI user**:
it edits drafts, a human reviews and publishes.

Endpoint: `https://cms.example.com/api/mcp` (Streamable HTTP, stateless).

## 1. Create an AI user and a token

1. **Users → New user**: name it after the assistant or person using it (e.g. "Claude – Anna"),
   role **ai**, no password (AI users cannot sign in to the admin).
2. **API tokens → New token**: scope **MCP**, "Acts as user" = that AI user. Copy the token (`shd_…`) —
   it is shown once. One token per person/device makes revoking easy.

## 2. Connect a client

### Claude Code

```sh
claude mcp add --transport http shade https://cms.example.com/api/mcp \
  --header "Authorization: Bearer shd_…"
```

### Claude Desktop

Claude Desktop's custom connectors expect OAuth, which SHADE does not provide. Use the `mcp-remote`
bridge in `claude_desktop_config.json` (Settings → Developer → Edit config):

```json
{
  "mcpServers": {
    "shade": {
      "command": "npx",
      "args": [
        "-y", "mcp-remote", "https://cms.example.com/api/mcp",
        "--header", "Authorization:Bearer ${SHADE_TOKEN}"
      ],
      "env": { "SHADE_TOKEN": "shd_…" }
    }
  }
}
```

Restart Claude Desktop; "shade" appears in the tools menu.

## 3. What the AI can and can't do

**Can** (these are the only tools):

| Tool | What it does | Permission |
| --- | --- | --- |
| `list_pages` | List pages with status | pages.read |
| `get_page` | Read a page's draft block tree (optionally in another language) | pages.read |
| `translate_block` | Translate one block's text into another language | pages.update |
| `list_block_types` | Available blocks, fields, variants, nesting rules | pages.read |
| `list_data_sources` | Data sources for List and Cards: names, settings, item fields | pages.read |
| `get_layout` | Read published navigation and footer | pages.read |
| `search_media` | Find images by filename/alt | media.read |
| `list_media_without_alt_text` | Images missing alt text | media.read |
| `create_draft_page` | Create a new **unpublished** page | pages.create |
| `add_block` | Add a block to a draft | pages.update |
| `update_block_props` | Change a block's props in a draft | pages.update |
| `move_block` | Move a block within a draft | pages.update |
| `remove_block_from_draft` | Remove a block from a draft (history keeps it) | pages.update |
| `set_alt_text` | Set an image's alt text (nothing else about the image); images on the live site are left to a person | media.update |

**Collections** (opt-in per collection with `ai: { read, write }`; see docs/collections.md):

| Tool | What it does |
| --- | --- |
| `list_collections` | Content types available to the AI, with their fields |
| `list_entries` | Entries of a collection (with `where` filters) |
| `get_entry` | One entry with its current version id |
| `create_draft_entry` | A new **unpublished** entry |
| `update_draft_entry` | A new draft version of an entry (published version untouched) |

**Can't**, by design — no tool exists for it and the ai role lacks the permission:

- publish or unpublish anything, or trigger a deploy
- delete pages or media, upload files
- edit navigation, footer, theme or site settings (including the deploy webhook)
- see or manage users, roles, API tokens or the audit log
- change an image's focal point or filename

Every AI write is a new page version by the AI user, recorded in the audit log with `via: mcp`.
The live site never changes until a human publishes.

## 4. Reviewing AI changes

**AI changes** in the admin lists every AI-authored version. "Awaiting review" means it is still the
page's latest draft. Open it in the editor, compare with the previous version, then publish — or
**Revert**, which restores the previous version as a new version (nothing is lost).

## Revoking access

**API tokens → Revoke** stops the client immediately. Deactivating the AI user revokes all its access.
