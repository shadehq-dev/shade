---
title: Home
description: What SHADE can do, how it is built and how to run it.
---

<!-- The docs site's home page (apps/docs). It uses Nuxt UI components; the other pages are plain Markdown. -->

::u-page-hero
#title
SHADE

#description
Self-Hostable Adaptive Data Engine: a self-hosted, block-based CMS. Content is edited in a Nuxt admin app and rendered
by a fully static Astro site. Each client gets their own instance and owns it outright: no licence keys, no external
services, and any competent developer can take it over.

These pages are written in the repository's `docs/` folder, next to the code, and published from `main`.

#links
  :::u-button
  ---
  to: /getting-started/introduction
  size: xl
  trailing-icon: i-lucide-arrow-right
  ---
  Get started
  :::

  :::u-button
  ---
  to: /guide
  size: xl
  color: neutral
  variant: subtle
  ---
  Browse the guide
  :::
::

::u-page-section
  :::u-page-grid
    ::::u-page-card
    ---
    to: /getting-started/introduction
    icon: i-lucide-rocket
    title: Introduction
    description: "What SHADE is, how its parts fit together and the ideas behind it."
    ---
    ::::

    ::::u-page-card
    ---
    to: /getting-started/deployment
    icon: i-lucide-server
    title: Setting up an instance
    description: "Running a client instance on Coolify: services, domains, settings and the first admin."
    ---
    ::::

    ::::u-page-card
    ---
    to: /guide
    icon: i-lucide-book-open
    title: Guide
    description: "Every feature: what users can do, who may do it, the screens and the rules."
    ---
    ::::

    ::::u-page-card
    ---
    to: /guide/ai/connecting
    icon: i-lucide-bot
    title: Connecting an AI assistant
    description: "Letting an AI assistant write drafts over MCP, with a person reviewing."
    ---
    ::::

    ::::u-page-card
    ---
    to: /developers/architecture
    icon: i-lucide-layers
    title: Architecture
    description: "The runtime picture, packages, dependency rules and how a request flows."
    ---
    ::::

    ::::u-page-card
    ---
    to: /developers/plugins
    icon: i-lucide-puzzle
    title: Writing a plugin
    description: "Adding a switchable feature: tables, routes, screens, blocks and permissions."
    ---
    ::::

    ::::u-page-card
    ---
    to: /project/roadmap
    icon: i-lucide-map
    title: Roadmap
    description: "The steps left before the first client launches, in order."
    ---
    ::::

    ::::u-page-card
    ---
    to: /project/known-issues
    icon: i-lucide-bug
    title: Known issues
    description: "Every known bug and gap, ranked, with links to the details."
    ---
    ::::
  :::
::
