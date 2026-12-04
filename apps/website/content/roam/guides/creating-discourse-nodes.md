---
title: "Creating discourse nodes"
date: "2025-01-01"
author: ""
published: true
---

The extension makes it easy to factor parts of your notes into formal nodes of a discourse graph (claims, evidence, etc.).

Steps to create a discourse graph node:

1. Select the text you want to turn into a formal discourse graph node
2. Press the trigger hotkey (default is `\`) to open up the Node Menu
3. Press the appropriate shortcut key (e.g., E for Evidence)

The system will create a new page with the text as title, appropriate metadata, and template you have defined.

## Demo

https://www.loom.com/share/471fcf7dc13246439cb35feedb110470

You can customize the template for specific nodes in the Settings Panel.

![](/docs/roam/node-template.png)

## Convert an existing page into a node

Open the page you want to convert. From Roam’s command palette, run **DG: Convert current page to discourse node**. The dialog starts with the current page title. Choose a node type, review the title, and click **Confirm**.

The extension renames the same page using the node type’s title format and appends its template below your existing blocks. Links to the page still lead to it after conversion.

## Insert a reference to an existing node

While editing a block, type the node search trigger (by default, `@`) at the start of the block or after a space. Type part of the node title. Use **Filter by type** to narrow the results, or choose **Only** beside a type to search just that type. Click a result or use the arrow keys and press **Enter**. Roam replaces the trigger and search text with a page reference.

![Node search results grouped by type in a Roam block](/docs/roam/node-search.png)
