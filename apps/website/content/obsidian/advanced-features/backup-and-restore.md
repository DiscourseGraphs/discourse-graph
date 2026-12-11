---
title: "Back up and restore a vault"
date: "2026-12-01"
author: ""
published: true
---

Your Markdown files contain your nodes. Discourse Graph stores their relationships, such as an Evidence note supporting a Claim, in `relations.json` at the top level of the vault. Your vault’s configuration folder (normally `.obsidian`) contains the plugin settings, including your node and relation types.

## Make a backup

Close the vault and copy its entire folder to a location outside the vault. Include its hidden configuration folder, `relations.json` if present, canvases, templates, and attachments.

Keep the backup outside the active vault. When the plugin starts, it merges valid nested copies of `relations.json` into the top-level file, keeps the top-level record for duplicate relation IDs, and deletes the merged copies.

## Check a restored copy

1. Close the original vault. Copy the backup into a separate folder outside the original vault so the backup itself stays intact. If the backup has Discourse Graph sync enabled, stay offline while checking the copy because the plugin starts sync when the vault opens.
2. In Obsidian’s vault switcher, choose **Manage vaults → Open folder as vault** and open the restored folder.
3. Open a discourse node that had a known relationship. Open its [discourse context](/docs/obsidian/core-features/discourse-context), check that the relationship appears, and follow it to the other note.
