---
title: "Sharing nodes with a group"
date: "2026-12-01"
author: ""
published: true
---

A sharing group lets teammates import selected nodes into another Roam graph or Obsidian vault. Start in a hosted Roam graph where your administrator has enabled **Node sharing**. Reload the graph after the setting changes.

## Choose a group

Your teammate must belong to a group you publish to. If you already share a group, select it in the publish dialog. Otherwise, run **DG: Open - Discourse settings** and follow the steps to [create or join a sharing group](/docs/obsidian/advanced-features/sharing-groups).

## Publish a node

1. Open the discourse node page in its original graph.
2. Run **DG: Share current node** from Roam’s command palette.
3. Under **Publish to group(s)**, select the groups that should receive the node. Click **Publish** and check the result.

## Import a teammate’s node

1. In the receiving graph, open the command palette. Choose **DG: Discover shared nodes** if your installation has that command, or **DG: Import shared nodes** if it uses the newer name. In version 0.23.0, discovery requires **Suggestive mode overlay**. With **DG: Import shared nodes**, discovery is included in **Node sharing**.
2. Search for a node by title or source space. Select the nodes you want, then click **Import selected**.
3. Check the import results. Imported pages are linked to their source, so you can refresh them when the author shares changes.

Use **Refresh** on an imported node page to retrieve its source content again, or run **DG: Refresh all imported nodes** to check for updates across the graph. A refresh can replace the imported page’s blocks. Keep your own annotations on a separate page and link to the imported node.
