---
title: "General settings"
date: "2025-06-27"
author: ""
published: true
---

The General settings page in the Discourse Graph plugin provides fundamental configuration options that affect how the plugin operates. Here are the available settings:

## Show IDs in frontmatter

This setting controls the visibility of identifiers in your note's frontmatter section.

- When enabled, node type IDs and relation type IDs will be visible in the frontmatter of your notes
- When disabled, these IDs will be hidden from view
- This can be useful if you prefer a cleaner frontmatter appearance while still maintaining the underlying structure

## Show discourse context overlay

This setting controls whether links to discourse nodes carry an inline badge showing how many relations the linked node has.

- When enabled, a badge appears after each link to a discourse node, in both Live Preview and Reading view
- Selecting a badge opens that node's discourse context in a popover, where you can review its relationships and add a new one
- A node with no relations shows a badge reading `0`, and its popover says "No discourse relation found"
- Links to notes that are not discourse nodes never show a badge
- When disabled, the badges are removed immediately; the [discourse context view](/docs/obsidian/core-features/discourse-context) remains available from the sidebar

## Discourse nodes folder path

Use **Default discourse nodes folder path** to choose a folder for new nodes, or leave the path empty to use the vault root. A **Folder path** set on an individual node type takes precedence.

Changes on the **General** tab save automatically.
