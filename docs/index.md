---
title: Home
description: How SHADE is built, why, and what is next.
---

<!-- The docs site's home page (apps/docs). It uses Nuxt UI components; the other pages are plain Markdown. -->

::u-page-hero
#title
SHADE

#description
Self-Hosted Adaptive Data Engine: a self-hosted, block-based CMS. Content is edited in a Nuxt admin app and rendered
by a fully static Astro site. Each client gets their own instance and owns it outright: no licence keys, no external
services, and any competent developer can take it over.

These pages are written in the repository's `docs/` folder, next to the code, and published from `main`.

#links
  :::u-button
  ---
  to: /architecture
  size: xl
  trailing-icon: i-lucide-arrow-right
  ---
  Start with the architecture
  :::

  :::u-button
  ---
  to: /roadmap
  size: xl
  color: neutral
  variant: subtle
  ---
  Roadmap
  :::
::

::u-page-section
  :::u-page-grid
    ::::u-page-card
    ---
    to: /features
    icon: i-lucide-list-checks
    title: Features
    description: What SHADE can do, feature by feature: who may do what, where, the rules and the open points.
    ---
    ::::

    ::::u-page-card
    ---
    to: /known-issues
    icon: i-lucide-bug
    title: Known issues
    description: Every bug and gap the feature reference found, ranked, with links to the details.
    ---
    ::::

    ::::u-page-card
    ---
    to: /architecture
    icon: i-lucide-layers
    title: Architecture
    description: The runtime picture, packages, dependency rules and how a request flows.
    ---
    ::::

    ::::u-page-card
    ---
    to: /collections
    icon: i-lucide-database
    title: Collections
    description: Content types, and how one definition becomes tables, validation and screens.
    ---
    ::::

    ::::u-page-card
    ---
    to: /plugins
    icon: i-lucide-puzzle
    title: Plugins
    description: Writing a plugin, and how admins switch plugins on and off.
    ---
    ::::

    ::::u-page-card
    ---
    to: /mcp
    icon: i-lucide-bot
    title: MCP
    description: Connecting an AI assistant, and what it may and may not do.
    ---
    ::::

    ::::u-page-card
    ---
    to: /deployment
    icon: i-lucide-server
    title: Deployment
    description: Setting up a client instance on Coolify.
    ---
    ::::

    ::::u-page-card
    ---
    to: /decisions
    icon: i-lucide-scale
    title: Decisions
    description: Why SHADE is built this way, and where it is going.
    ---
    ::::
  :::
::
