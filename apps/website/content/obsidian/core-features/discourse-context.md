---
title: "Exploring your discourse graph"
date: "2025-01-01"
author: ""
published: true
---

## Opening the discourse context

The discourse context view is your main tool for exploring relationships between nodes in your graph. There are several ways to open it:

### Method 1: Using the sidebar icon

Click the telescope icon on the left sidebar to toggle the discourse context view.
![open discourse context](https://firebasestorage.googleapis.com/v0/b/firescript-577a2.appspot.com/o/imgs%2Fapp%2Fdiscourse-graphs%2FE10krHZcDM.png?alt=media&token=c1796a9f-7e51-437f-913d-91f5433d9bab)

### Method 2: Using the command palette

1. Open the Command Palette (`Cmd/Ctrl + P`)
2. Search for "discourse context"
   ![command palette](https://firebasestorage.googleapis.com/v0/b/firescript-577a2.appspot.com/o/imgs%2Fapp%2Fdiscourse-graphs%2F5ybScaQISO.png?alt=media&token=2b36f0e7-4247-47b7-a53d-c784dfd4609b)

### Method 3: Using hotkeys

You can configure a custom hotkey in the Obsidian settings to quickly toggle the discourse context view.

3. Configure a custom hotkey in settings

### Method 4: Using the discourse context overlay

Links to a discourse node show a small badge with the number of relations that node has. Select the badge to open its discourse context in place, without leaving the note you are reading.

The badge appears in both Live Preview and Reading view, on every link to a discourse node. A node with no relations yet shows a badge reading `0`, and opening it says "No discourse relation found" alongside the option to add one. You can turn the badge off in [General settings](/docs/obsidian/configuration/general-settings).

## Reuse a related note in your writing

Open the context panel alongside the note you are editing. Drag a related note’s title from the panel into the editor to insert a link. Obsidian uses the link format configured under **Files and links**.

## Review an imported relation

When an import brings in a new relation, open either endpoint in the context panel and look under **Relationships**. Expand the tentative relations if they are hidden. Select the checkmark labeled **Accept relationship** beside the related note to move it into **Current Relationships**. Accepted relations count toward the inline badge.

## Using the discourse context

The discourse context view shows you:

- All relationships the current node has with other nodes
- Types of relationships (supports, contradicts, etc.)
- Quick access to related nodes
- Tools for creating new relationships

You can use this view to:

- Navigate between related nodes
- Understand how nodes connect to each other
- Add new relationships
- Get a quick overview of your graph structure

The overlay badge opens the same relationships in a popover, so it shows exactly what the sidebar view would show for that node. Relations that are still waiting to be accepted after an import are not counted in the badge; open the discourse context view to review those.
