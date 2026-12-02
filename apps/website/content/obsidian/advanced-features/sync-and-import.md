---
title: "Sync and Import"
date: "2026-02-16"
author: ""
published: true
---

The Sync and Import feature allows you to synchronize your discourse nodes with the Discourse Graph database and share them with collaborators. Once enabled, you can publish nodes to a shared group space and import nodes published by others.

To share your node types, relation types, and templates instead of your nodes, see [Import and export schema](/docs/obsidian/advanced-features/schema-import-export).

> **Note:** This feature is in **beta** on desktop. The sync functionality requires an active connection to the Discourse Graph database.

> **Warning:** When using sync and import:
>
> - Don't edit the things you imported
> - Don't click to create new files (from imported nodes)
> - Don't delete imported node types

## Enabling sync mode

### Step 1: Open settings

Open the Discourse Graph plugin settings:

1. Open **Obsidian settings** (click the gear icon in the bottom-left corner, or press `Cmd/Ctrl + ,`)
2. Scroll down in the left sidebar to **community plugins**
3. Find **Discourse Graph**

### Step 2: Reveal the admin panel

The sync feature is located in a hidden **admin panel** tab that is not visible by default.

1. While on the Discourse Graph settings page, press `Cmd + Shift + A` (Mac) or `Ctrl + Shift + A` (Windows/Linux)
2. A new **admin panel** tab will appear in the settings tab bar

![Admin panel tab revealed](/docs/obsidian/sync-setting.png)

### Step 3: Enable sync mode

Enabling sync uploads your discourse nodes, including their titles and full note contents, to the Discourse Graph database. It also uploads relationships, node and relation types, and the contents of template files configured for those node types. Node titles go to OpenAI to generate embeddings for search. Publish individual nodes when you want a group to be able to read them.

1. In the **admin panel** tab, find the **(BETA) Sync mode enable** toggle
2. Click the toggle to enable sync mode
3. Wait for the **Sync mode initialized successfully** notice. The toggle saves automatically.

While sync is on, the plugin monitors file changes and syncs updates in the background.

## Publishing a discourse node

Publishing makes a synced discourse node available to other members of your group. This is how you share your work with collaborators.

### Prerequisites

Before publishing, make sure:

- **Sync mode is enabled** (see above)
- **You are a member of the group you want to publish to.** With sync enabled, open **Manage groups** in the admin panel to see your groups.
- The node was created in your vault and has a `nodeTypeId` in its frontmatter. Imported nodes are view only.
- The discourse node has been **synced at least once** (it must have a `nodeInstanceId` in its frontmatter — this is assigned automatically after the first sync)

### Steps to publish

1. **Open the discourse node** you want to publish in the editor

2. **Open the command palette** by pressing `Cmd/Ctrl + P`

3. **Search for the publish command** by typing "Publish" and select **"Discourse Graph: Publish current node to lab space"**
   ![Publish command in palette](/docs/obsidian/publish-command.png)

4. Choose the group you want to share with, or choose **Publish to all groups**. A checkmark identifies groups that already have the node. Publishing syncs embedded assets to shared storage and records the selected groups in the node’s `publishedToGroups` frontmatter.

5. A notice confirms publication.
   ![Node published successfully](/docs/obsidian/publish-success.png)

**Note on publishing relations:** Relations between nodes are published **automatically** — you do not need to publish them separately. When you publish a node, the plugin checks all its relations and publishes any where:

- Both the source and destination nodes are published to the same group, **and**
- The relation type is defined in your discourse relation settings

## Importing discourse nodes from another space

Importing allows you to bring published discourse nodes from other group members into your vault.

### Steps to import

1. **Open the command palette** by pressing `Cmd/Ctrl + P`

2. **Search for the import command** by typing "Import" and select **"Discourse Graph: Import nodes from another space"**

![Import command in palette](/docs/obsidian/import-command.png)

3. The **import nodes** modal will open and begin loading available nodes from your groups. Once loaded, you will see a list of importable nodes **grouped by space**. Each space section shows the space name and available nodes.

![Selecting nodes to import](/docs/obsidian/import-modal.png)

4. Select the nodes you want and click **Next**. The **Import preview** lists the following changes.
   - Number of nodes and relations to be imported
   - Any new node types that will be added to your vault
   - Any new relation types that will be added
   - Any new discourse relation triplets (source → relation → destination) that will be established

5. Click **Confirm Import**. A progress bar tracks the import, and a notice reports the result.

Imported nodes are saved in an `import/{spaceName}/` folder in your vault, preserving the original space organization.

![Import location](/docs/obsidian/import-location.png)

> **Note:** Relations are only imported when **both** the source and destination nodes are present in your local vault (either as previously imported nodes or nodes you already have locally). Relations whose endpoints are missing will be skipped.

---

## Refreshing imported nodes

After importing, you can fetch the latest content from the original sources to keep your imported nodes up to date.

1. **Open the command palette** by pressing `Cmd/Ctrl + P`
2. Search for "Fetch" and select **"Discourse Graph: Fetch latest content from imported nodes"**
3. The plugin will check each imported node for updates and refresh any that have changed

![Refreshing imported nodes](/docs/obsidian/refresh-imported.png)

To refresh a single imported node, open it and click **Refresh** in the discourse context panel. Refreshing replaces direct edits to the imported note.

![Refresh button](/docs/obsidian/refresh-button.png)

## Summary of commands

- **Sync discourse nodes to Supabase**: Manually sync all discourse nodes to the database
- **Publish current node to lab space**: Publish the active discourse node to your group, including any relations whose other endpoint is already published to the same group
- **Import nodes from another space**: Open the import modal to browse and import shared nodes along with their relations
- **Fetch latest content from imported nodes**: Refresh all imported nodes with the latest content

## Troubleshooting

- **"Sync mode is not enabled"** — You need to enable sync mode in the admin panel first (see [Enabling sync mode](#enabling-sync-mode) above)
- **"Please sync the node first"** — The node hasn't been synced yet. Wait for automatic sync or trigger a manual sync via the command palette using **"Discourse Graph: Sync discourse nodes to Supabase"**.

![Sync command](/docs/obsidian/sync-command.png)

- **"You are not a member of any groups"** — You need to be added to a group before you can import nodes. Contact your team administrator
- **No importable nodes found** — Either no nodes have been published to your groups, or you have already imported all available nodes
- The frontmatter fields related to sync are normally hidden. You can choose to display them in the setting panel
  ![Show frontmatter](/docs/obsidian/show-frontmatter.png)
