# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project does not follow [Semantic Versioning](https://semver.org/), here's what we do instead:

- Major version bumps are very rare and we reserve them for special changes that signify a paradigm shift of some kind.
- Minor version bumps are released on a regular cadence.
- Patch version bumps are for bugfixes and hotfixes.

## [0.24.0] - 2027-01-01

### Added

- **Settings search** - Search settings by name or description and jump straight to the matching setting. ([ENG-2184](https://linear.app/discourse-graphs/issue/ENG-2184/add-search-to-the-settings-panel))
- **Create node slash command** - “DG: Create/Insert discourse node” is available in Roam's `/` menu and inserts the new node where you typed. ([ENG-2345](https://linear.app/discourse-graphs/issue/ENG-2345/add-the-create-node-command-to-the-roam-slash-menu))
- **Canvas image conversion** - Hover over or select a canvas image to get a button that turns it into a discourse node. A new node keeps the picture only if “Key image” is on for its type. ([ENG-1356](https://linear.app/discourse-graphs/issue/ENG-1356/implement-image-to-node-conversion-flow-via-icon-button-in-tldraw-roam))
- **Canvas shape conversion** - Sticky notes and shapes with text can be converted to discourse nodes from the right-click menu. ([ENG-1884](https://linear.app/discourse-graphs/issue/ENG-1884/add-convert-to-node-option-to-right-click-menu-for-tldraw-shape-to))
- **Canvas text links** - Add, edit, open, or remove a link on canvas text. ([ENG-2227](https://linear.app/discourse-graphs/issue/ENG-2227/add-link-support-to-tldraw-text-shapes-in-roam))
- **Canvas relation types** - With stored relations on, dragging between two canvas nodes lets you add an existing relation type for that pair of node types. Reload the page to draw the new type. ([ENG-2242](https://linear.app/discourse-graphs/issue/ENG-2242/implement-new-relation-menu-empty-state), [ENG-2243](https://linear.app/discourse-graphs/issue/ENG-2243/add-an-existing-discourse-relation-from-relation-menu))
- **Relations page** - The `roam/js/discourse-graph/relations` page shows your stored relations in a table you can search, filter, and sort. ([ENG-2396](https://linear.app/discourse-graphs/issue/ENG-2396/prototype-an-inline-roam-relations-browser), [ENG-2406](https://linear.app/discourse-graphs/issue/ENG-2406/refine-the-inline-roam-relations-browser))
- **Candidate nodes in search** - When Advanced Node Search is enabled, its display options have a “Show candidate nodes” switch that includes blocks tagged as candidate nodes. ([ENG-2366](https://linear.app/discourse-graphs/issue/ENG-2366/show-candidate-nodes-as-results-in-roam-advanced-node-search), [ENG-2367](https://linear.app/discourse-graphs/issue/ENG-2367/scroll-to-a-candidate-result-in-context-of-its-page-in-the-roam-search))
- **SmartBlock aliases** - SmartBlocks in personal sidebar favorites can have an alias. ([ENG-2535](https://linear.app/discourse-graphs/issue/ENG-2535/support-aliases-for-smartblock-favorites-in-the-roam-sidebar), [ENG-2550](https://linear.app/discourse-graphs/issue/ENG-2550/show-only-the-alias-for-aliased-smartblock-favorites-in-roam))
- **Overlay example** - The “Overlay” setting under Discourse context has a “Show example” link that previews the overlay. ([ENG-2451](https://linear.app/discourse-graphs/issue/ENG-2451/settings-descriptions-are-text-only-add-a-visual-example-slot-starting))

### Changed

- **Settings layout** - Settings are grouped by topic (Preferences, Features, Grammar, and Advanced) instead of Personal and Global, and no longer stretch across wide screens. ([ENG-2189](https://linear.app/discourse-graphs/issue/ENG-2189/reorganize-roam-settings-replace-the-personalglobal-split-with-four), [ENG-2511](https://linear.app/discourse-graphs/issue/ENG-2511/reduce-roam-settings-modal-whitespace-on-full-width-displays))
- **Node settings** - Node types open from Grammar, with most of each type's settings on one page in collapsible sections. ([ENG-2186](https://linear.app/discourse-graphs/issue/ENG-2186/grammar-nodes-drill-down-and-settings-navigation-primitive), [ENG-2188](https://linear.app/discourse-graphs/issue/ENG-2188/node-type-settings-are-spread-across-seven-inner-tabs-put-them-on-one), [ENG-2409](https://linear.app/discourse-graphs/issue/ENG-2409/long-settings-pages-are-hard-to-scan-add-collapsible-sections-and))
- **Export options** - Export settings moved from Settings to “Export options” in the Export dialog. ([ENG-2185](https://linear.app/discourse-graphs/issue/ENG-2185/move-export-settings-out-of-settings-into-the-export-panel))
- **Node menu** - Choosing a node type with text highlighted opens the create node dialog, prefilled with that text, instead of creating the node right away. ([ENG-1893](https://linear.app/discourse-graphs/issue/ENG-1893/node-menu-trigger-with-highlighted-text-should-bring-up-create-node))
- **Node format patterns** - Node formats are now read as plain text. A format such as `(CLM|Claim) - {content}` no longer finds both kinds of pages. A specification can match both in queries, but node search and the Create Relation dialog go by the format only. ([ENG-2176](https://linear.app/discourse-graphs/issue/ENG-2176/escape-regex-metacharacters-in-discourse-node-format-expressions))
- **Canvas embeds** - Canvases embedded in linked references and query results load only when you click them. ([ENG-2010](https://linear.app/discourse-graphs/issue/ENG-2010/canvas-rendering-in-link-references-causes-performance-issues))
- **Left sidebar settings** - The Favorites gear opens Left sidebar settings in one click, and Enter saves a personal favorite's alias. ([ENG-2532](https://linear.app/discourse-graphs/issue/ENG-2532/open-roam-left-sidebar-settings-in-one-click), [ENG-1257](https://linear.app/discourse-graphs/issue/ENG-1257/enter-to-complete-node-modal-for-add-alias-for-a-left-sidebar-shortcut))

### Fixed

- **PDF export** - Exporting pages as PDF works again. ([ENG-2507](https://linear.app/discourse-graphs/issue/ENG-2507/cannot-export-page-as-pdf))
- **Canvas node titles** - Renaming a page node from the canvas updates its page title again. ([ENG-2463](https://linear.app/discourse-graphs/issue/ENG-2463/unable-to-update-title-of-node-created-from-tldraw-canvas-shape))
- **Canvas image placement** - Images converted to nodes replace the line that the node type's “Query builder reference” key image setting finds, also if that line has text. Before, a new node's image usually went to the top of the page. ([ENG-2362](https://linear.app/discourse-graphs/issue/ENG-2362/respect-query-builder-image-placement-when-converting-images-to-nodes))
- **Share Data** - The Share Data dialog stays open when opened from the discourse context of a page reference. ([ENG-1967](https://linear.app/discourse-graphs/issue/ENG-1967/share-data-popup-closes-in-page-reference-discourse-context-overlay))
- **Node formats** - Node formats that contain characters such as parentheses now match their own pages. ([ENG-2176](https://linear.app/discourse-graphs/issue/ENG-2176/escape-regex-metacharacters-in-discourse-node-format-expressions))
- **Create Relation dialog** - After you create a relation, a message tells you if more than one relation type matched. ([ENG-2516](https://linear.app/discourse-graphs/issue/ENG-2516/fix-ambiguous-matches-in-roams-create-relation-dialog))
- **Personal favorites** - A newly added block appears in Left sidebar settings right away. ([ENG-2534](https://linear.app/discourse-graphs/issue/ENG-2534/keep-personal-roam-sidebar-favorites-in-sync-when-adding-and-removing))
- **Sidebar aliases** - Changing the alias of a personal favorite again no longer leaves an extra “Alias” block behind each time. ([ENG-2560](https://linear.app/discourse-graphs/issue/ENG-2560/reuse-the-existing-alias-block-when-a-roam-sidebar-favorites-alias-is))
- **SmartBlocks templates** - When a node type's template has SmartBlocks commands, new nodes get their result, such as today's date, also if the template is only in the new settings. Before, they could get the command itself or stay empty. ([ENG-1706](https://linear.app/discourse-graphs/issue/ENG-1706/smartblock-templates-fail-silently-when-legacy-template-tree-block-is))
- **Node search** - The “Only” button in the node search menu no longer stretches across the filter row. ([ENG-2194](https://linear.app/discourse-graphs/issue/ENG-2194/node-summoning-menu-only-button-stretches-across-filter-row))
- **Settings docs links** - Documentation links in settings open the page that describes the setting. ([ENG-2407](https://linear.app/discourse-graphs/issue/ENG-2407/settings-docs-links-point-to-wrong-or-unrelated-docs-pages))

## [0.23.0] - 2026-09-15

### Added

- **Canvas node context** - Selected node cards show relations in a tabbed context menu, with controls to add or remove related nodes from the canvas. ([ENG-2037](https://linear.app/discourse-graphs/issue/ENG-2037/add-tabbed-node-card-context-menu-to-roam-tldraw))
- **Canvas search** - Search filters discourse nodes in the canvas drawer. ([ENG-2178](https://linear.app/discourse-graphs/issue/ENG-2178/add-search-to-filter-nodes-to-canvas-drawer-in-tldraw-roam))
- **Canvas tagging** - Add tags directly from canvas block cards. ([ENG-2088](https://linear.app/discourse-graphs/issue/ENG-2088/implement-add-tag-to-block-button))
- **Semantic node search** - Advanced Node Search uses Roam semantic search when available, with keyword fallback. ([ENG-1734](https://linear.app/discourse-graphs/issue/ENG-1734/add-roam-semantic-search-to-advanced-node-search))

### Changed

- **Settings migration** - New graphs use props-based settings by default, while existing graphs migrate once and retain explicit administrator choices. ([ENG-2173](https://linear.app/discourse-graphs/issue/ENG-2173/use-props-based-settings-by-default))

### Fixed

- **Canvas loading** - Directly opening or reloading a canvas no longer triggers the `.next` error. ([ENG-2211](https://linear.app/discourse-graphs/issue/ENG-2211/fix-recurring-roam-canvas-direct-load-next-error))
- **Canvas relation UI** - The obsolete canvas context overlay has been removed in favor of the node-card context menu. ([ENG-2096](https://linear.app/discourse-graphs/issue/ENG-2096/remove-the-discourse-context-overlay-from-roam-canvas))
- **Relation selectors** - New relations cannot use generic Page, Block, or Any endpoints. ([ENG-2097](https://linear.app/discourse-graphs/issue/ENG-2097/exclude-page-block-and-any-from-relation-endpoint-selectors))
- **Query deletion** - Delete Query uses the correct API for page-backed and block-backed queries. ([ENG-2205](https://linear.app/discourse-graphs/issue/ENG-2205/use-the-correct-roam-delete-api-for-query-pages))
- **Error styling** - Error messages use a consistent text color. ([ENG-1963](https://linear.app/discourse-graphs/issue/ENG-1963/standardize-roam-error-text-on-text-red-700))
- **Duplicate shortcuts** - Duplicate node shortcuts are handled without conflicting bindings. ([ENG-2055](https://linear.app/discourse-graphs/issue/ENG-2055/handle-duplicate-node-shortcuts))

## [0.22.0] - 2026-08-15

### Added

- **Page drag to canvas** - Pages can be dragged onto the canvas to create node shapes. ([ENG-1373](https://linear.app/discourse-graphs/issue/ENG-1373/drag-and-drop-pages-to-canvas))
- **Cloud collaborator names** - Remote collaborator cursors now show Roam user display names on shared canvases. ([ENG-1959](https://linear.app/discourse-graphs/issue/ENG-1959/show-roam-user-names-on-cloud-canvas-collaborator-cursors))
- **Suggestive-mode adoption notification** - Users are notified when a suggested node is added to the outline. ([ENG-1136](https://linear.app/discourse-graphs/issue/ENG-1136/notify-user-when-suggestive-mode-suggested-node-is-added-to-the))

### Changed

- **Canvas relation fallback** - Canvas files using the `discourse-relation` type can now open without crashing on older builds. ([ENG-1956](https://linear.app/discourse-graphs/issue/ENG-1956/add-discourse-relation-type-as-fallback-during-version-transition))
- **Discourse context overlay** - The overlay UI was simplified, and the global left sidebar fold toggle is now personal. ([ENG-1140](https://linear.app/discourse-graphs/issue/ENG-1140/implement-simplified-discourse-context-overlay), [ENG-1819](https://linear.app/discourse-graphs/issue/ENG-1819/global-left-sidebar-fold-toggle))
- **Page preview** - Roam page preview has been removed. ([FEE-862](https://linear.app/discourse-graphs/issue/FEE-862/retire-or-revamp-page-preview))

### Fixed

- **Canvas editing** - An edit button is available for rendered canvas blocks, page titles stay in sync while editing, and extra relation shapes no longer appear when converting to cloud canvas. ([ENG-1792](https://linear.app/discourse-graphs/issue/ENG-1792/add-edit-block-button-to-rendered-dg-canvas), [ENG-1928](https://linear.app/discourse-graphs/issue/ENG-1928/edit-node-title-in-canvas-doesnt-check-if-the-title-has-been-changed), [ENG-1929](https://linear.app/discourse-graphs/issue/ENG-1929/multiple-additional-relations-created-when-converting-to-cloud-canvas))
- **Canvas layout** - Discourse nodes stay within bounds at browser zoom, the context overlay button no longer appears on blocks, and canvas viewport state is remembered when navigating back. ([ENG-2044](https://linear.app/discourse-graphs/issue/ENG-2044/fix-discourse-node-bounds-when-roam-loads-at-browser-zoom), [ENG-2060](https://linear.app/discourse-graphs/issue/ENG-2060/remove-discourse-context-overlay-button-from-blocks-on-canvas), [ENG-1950](https://linear.app/discourse-graphs/issue/ENG-1950/remember-zoomview-for-canvas-when-you-navigate-back-to-that-canvas))
- **Discourse context panels** - The context panel no longer bleeds out of bounds, and the node title context now appears without needing overlay mode. ([ENG-2029](https://linear.app/discourse-graphs/issue/ENG-2029/discourse-context-bleeds-out-of-bounds-in-sidebar), [ENG-2030](https://linear.app/discourse-graphs/issue/ENG-2030/discourse-context-under-page-title-doesnt-show-up-unless-overlay-is-on))
- **Sidebar navigation** - Clicking text for blocks that contain smartblocks now navigates correctly. ([ENG-1990](https://linear.app/discourse-graphs/issue/ENG-1990/left-sidebar-doesnt-let-you-navigate-to-a-block-containing-a))
- **Sidebar opening** - New nodes now respect the “Disable sidebar open” setting. ([ENG-2032](https://linear.app/discourse-graphs/issue/ENG-2032/disable-sidebar-open-not-respected))
- **Issue templates** - Creating a new issue node no longer inserts duplicate templates. ([ENG-2028](https://linear.app/discourse-graphs/issue/ENG-2028/prevent-duplicate-issue-templates-on-node-creation))
- **Duplicate node alert** - The duplicate node alert feature has been removed from DG pages. ([ENG-1953](https://linear.app/discourse-graphs/issue/ENG-1953/remove-duplicate-node-alert-on-dg-pages))
- **Relation handling** - A tldraw arrow can be converted into a DG relation, the Add Source arrow is gone, and reciprocal stored relations now update correctly. ([ENG-1477](https://linear.app/discourse-graphs/issue/ENG-1477/implement-ability-to-convert-a-tldraw-arrow-to-a-dg-relation), [ENG-1958](https://linear.app/discourse-graphs/issue/ENG-1958/remove-add-source-reference-arrow), [ENG-1711](https://linear.app/discourse-graphs/issue/ENG-1711/reciprocal-stored-relations-not-updating-after-being-added))
- **Relations settings** - Source, Relation, and Destination columns in Roam relations settings are sortable. ([ENG-2132](https://linear.app/discourse-graphs/issue/ENG-2132/add-sortable-columns-to-roam-relations-settings))

## [0.21.0] - 2026-06-22

### Changed

- **Build metadata includes the commit SHA** - Release builds now stamp version metadata with the build commit, and branch builds keep the date/branch/commit format.
- **Per-install Roam extension version telemetry** - Extension load analytics now include per-install version metadata to help debug Roam app dev URL caching.
- **Canvas shape nodes use discourse-node** - Canvas shape nodes now use the shared `discourse-node` type instead of the old `node-type` identifier.
- **Legacy anchor-backed node types removed** - Canvas node type handling no longer includes the unused legacy anchor path.

### Fixed

- **Color picker writes are debounced** - Dragging the discourse node color picker now updates the UI immediately but saves the final color after a short pause instead of writing on every change.

## [0.20.0] - 2026-06-21

### Added

- **Advanced search (BETA, behind admin flag)** - New node search dialog with filtering, sorting, preview, result insertion, and opening results in the main panel or right sidebar.
- **Canvas sharing** - Share Data now appears in the canvas selection menu for selected discourse nodes.
- **Convert existing page to node** - Command palette action to turn an existing page into a discourse node.

### Changed

- **Custom favorites in sidebar** - Query sections render in the sidebar, and drag reorders now persist.
- **Custom favorites in sidebar** - Global and personal settings tabs stay hidden when the left sidebar feature is off, and the global section starts open when it has children.
- **SmartBlocks in Custom favorites in sidebar** - SmartBlocks render as clickable items in the left sidebar.
- **Canvas shortcuts** - Per-user canvas keyboard shortcuts now work with the new settings flow.
- **Canvas embed** - Embedded canvas selection now works with the mouse, and duplicate node-type shortcuts are no longer assigned.

### Fixed

- **Image resizing** - Image controls no longer overlap the resize handle.
- **Suggestion mode** - Reflow on first load is corrected, and searching from all pages works again.
- **Node type menu** - The node type menu now scrolls when there are many node types.
- **Create relation flow** - The relation dialog no longer closes when there is no match, and incomplete relation types no longer crash the canvas.
- **Template editing** - Changing a node template no longer fails with a duplicate block error.
- **Search result tags** - Search result tags no longer show a leading `#`.
- **Roam sync** - Missing concepts are recovered during sync, and page-load observer paths no longer repeat settings reads as often.

## [0.19.0] - 2026-05-11

### Added

- **Left sidebar commands** - add custom sidebar commands, starting with Create Node
- **Canvas relations** - add relation creation through drag handles in tldraw
- **Canvas clipboard** - add filtering, searching, and sorting controls

### Changed

- **Create Node flow** - improve the node creation dialog with longer titles, title-first field order, highlighted-text prefills, empty node-type selection, and safer node-type locking
- **Node settings** - show node tags below the tag input and move node color selection into the General tab

### Fixed

- **Discourse Context overlay** - fix overlay cleanup and repeated hover triggering in rendered query blocks
- **Large graph syncs** - batch concept upserts to reduce sync timeouts on large graphs
- **Roam observers** - prevent duplicate page-reference observers from being registered
- **Discourse Context settings** - fix settings blocks appearing in pages after using Hide Interface
- **Canvas text** - fix canvas nodes unexpectedly defaulting to the Draw font
- **Canvas embeds** - improve block embed click behavior

## [0.18.0] - 2026-03-29

### Added

- **Create Node command** - add a dedicated discourse node creation command in Roam
- **Canvas clipboard awareness** - show or hide nodes that are already on the canvas and support formalizing candidate nodes directly from canvas embeds
- **Real-time canvas migration** - add an explicit sync mode and migration path from local canvases to real-time canvases

### Changed

- **Left sidebar** - allow adding blocks to custom favorites in the sidebar
- **Stored relations settings** - move stored-relations controls into Personal Settings and make the migration flow more user-facing
- **Canvas relations** - improve relation-arrow labeling and keep the relation tool flow active after creating a relation
- **Canvas refresh** - update canvas node titles when source page titles change
- **Query Builder** - improve DNP detection and support `is in canvas` for newer canvas schemas

### Fixed

- **Canvas stability** - fix multiple canvas loading and runtime errors, including old canvases failing to open and asset metadata crashes
- **Create Node flow** - fix node-type mismatches, focus-jump issues, unbounded search results, and incorrect `@source` title handling
- **Canvas tools** - fix tool-lock behavior for the discourse tool
- **Performance** - fix a slow sync or query regression caused by discourse-node change detection
- **Query Builder** - fix column layout preferences not being preserved
- **Release build** - fix the official deployment build missing required database environment variables
- **Canvas titles** - fix incorrect auto-generated page titles when a canvas is opened in the right sidebar

## [0.17.0] - 2026-02-08

### Added

- **Create Node flow** - new consolidated node creation experience in Roam
- **Canvas: paste references into canvas** - paste block or page references directly into the canvas
- **Canvas: drag-and-drop blocks** - drag Roam blocks directly into the canvas
- **Node colors in settings** - show node colors for nodes via settings

### Changed

- **Discourse Context placement** - move context panel to top of discourse node pages
- Node Summoning Menu - collapse filter menu behavior after clicking "only"
- **Canvas** - Upgrade tldraw to 2.4.0

### Fixed

- **Canvas**
  - Fix incorrect image sizing after Canvas 2.3.0 upgrade
  - Remove Discourse Overlay from `@source` titles where inappropriate
- **Relations & nodes**
  - Improve handling of incomplete or missing node definitions
  - Improve character handling in node titles (bold, italic, namespaced, etc)
- Misc
  - Standardized terminology in settings and documentation

## [0.16.0] - 2026-01-11

### Added

- **Base JSON-LD export**
- **Canvas clipboard:** add a canvas page to the clipboard to view all nodes on that canvas
- **Left sidebar:** allow editing of section names
- **Query Builder:** column view "render" added, uses `renderString` API to render links, block references, etc

### Changed

- **Query metadata is hidden by default**, plus a command palette command to toggle it
- **Performance:** optimize discourse node page observer checks

### Fixed

- **Discourse Context Overlay:**
  - fix failure to add reified relations from the overlay
  - component not loading
- **Canvas:** inconsistent "send nodes to canvas" behavior
- **Relations:** prevent moving the entire relation arrow; drag only changes bend in Roam

## [0.15.0] - 2025-12-24

### Added

#### Node Tags

- You can now designate special hashtags as **Node Tags** to automatically treat those blocks as Discourse Graph nodes.
- For example, tagging a block with `#Evidence` or `#Claim` will formalize it as an Evidence/Claim node in the graph.
- Node Tags are:
  - Configurable in the plugin settings (with **Evidence** and **Claim** provided as defaults).
  - Visually distinct with color-coding.
  - Supported on images - allowing images to function as nodes.

#### Left Sidebar for Favorites

- A new **Favorites Sidebar** helps you organize important pages and blocks.
- Features include:
  - The ability to favorite pages or blocks.
  - Custom nicknames (aliases) for any item.
  - Grouping favorites into custom user-defined sections.
  - Drag-and-drop reordering.
- Fully customizable per user - great for multiplayer workspaces.

#### Node Search Menu Improvements

- The node-summoning menu now supports:
  - **Multi-select filtering**, allowing multiple filters/tags to narrow results.
  - A new default trigger key: `@` - for easier and quicker access.

#### Quick Toggle for Context Overlay

- You can now toggle the **Discourse Context Overlay** directly from the command palette.
- This provides a faster way to show/hide the overlay without adjusting settings manually.

#### Revamped Help Menu

- The in-app help interface has been redesigned:
  - The **Send Feedback** button is now a floating action button (FAB) with the Discourse Graph logo.
  - The Help menu UI includes cleaner styling and new hover effects.

#### Query Builder Enhancements

- Significant usability improvements:
  - Search filters in query results are now persistent.
  - The "Rows per page" control is now in a dropdown menu.
  - Queries now support multiple `:in` input variables simultaneously.
  - Columns can be hidden via the new **Column Views** feature.

#### Canvas & Visualization Updates

- We've upgraded to **tldraw v2.3.0** - a major update:
  - You'll be prompted to migrate your canvases when reopening them.
  - Contact us if you experience any migration issues.
- Additional enhancements:
  - You can now open the canvas in the **Roam sidebar** for split-view editing.
  - The new **Canvas Clipboard panel** allows drag-and-drop from a node list into the canvas.
  - Support for `.webp` image files has been added - these now display properly.
  - A new setting allows you to disable **auto-adding discourse relations** when adding a node to the canvas.
  - The canvas drawer has been moved inside the tldraw interface.

#### Streamline Styling Toggle

- A new optional visual mode offers a refined appearance for:
  - Page references
  - Checkboxes
  - Sidebar
  - Tables
  - Other UI elements

#### Telemetry Controls

- Added a **Disable Telemetry** toggle in Personal Settings.
- Lets you opt out of:
  - Error logging
  - Minimal activity tracking
- Note: we use telemetry strictly to identify bugs and improve plugin quality.

### Fixed

- Fixed an issue where canvases would get stuck at **"Loading..."**
- Resolved compatibility problems with the **Roam Highlighter** extension.
- Fixed a bug where the node-summoning menu sometimes missed relevant results.
- Multiple Query Builder issues resolved:
  - Column resizing bugs
  - Multiple input handling
- Numerous additional bug fixes, UI improvements, and performance upgrades for a smoother overall experience.
