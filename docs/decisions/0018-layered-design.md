# 0018 — Layered design: theme first, client CSS on top

## Context
Clients want freedom over how their site looks, while blocks must keep working across every client and update.

## Decision
- A **default palette and type scale** (the theme) that every block uses through CSS variables, as today.
- **The client's own CSS** is layered on top of the theme.
- The exact controls (theme editor, per-block style options, where custom CSS is written) are designed together
  with the visual builder, where the theme becomes a full-page editor with preview controls (see 0008).

## Consequences
- Blocks never hard-code colours, fonts or spacing; they read theme variables.
- Custom CSS can break after a block's markup changes; the visual builder work decides how far custom CSS
  reaches (for example stable class names per block).
