# Proposal

> [!NOTE]
> Snapshot of the spec the team [agreed to on 2026-11-30](https://roamresearch.com/#/app/discourse-graphs/page/f8Un-O2w5), for product v0. It doesn't change after merge. Later decisions live in the Linear tickets.
>
> - Change from the Roam draft: the API prefix is `/api/internal/v1`, not `/api/v1` (decided 2026-12-29, before merge).
> - Agreed Roam draft: [OpenSpec v2 for Headless MCP retrieval](https://roamresearch.com/#/app/discourse-graphs/page/igzkQFr4r)
> - Linear project: [Headless DG retrieval API and MCP from database](https://linear.app/discourse-graphs/project/headless-dg-retrieval-api-and-mcp-from-database-ad54e4b70357)

## Why

Users want to retrieve relevant synced discourse nodes from their agent without opening Roam or Obsidian, and without a separate integration for each platform. This v0 ships a retrieval API and a local MCP that exposes that API to agent clients. The MCP uses a read-only session of the space account, handed over by the plugin.

## What Changes

- **A retrieval API** at `/api/internal/v1` (versioned HTTP routes) in `apps/website`, with four read-only operations: get a node, search nodes, list node types, and get discourse context. It is the one retrieval service and the only backend of the MCP.
- **A local MCP** that exposes each API operation as a tool. Users install it from npm, and the agent client launches it. Supported clients: Claude Desktop, Claude Code and Codex.
- **Identity follows Option A2** ([decision](https://roamresearch.com/#/app/discourse-graphs/page/guIcK3Z9M), [options compared](https://roamresearch.com/#/app/discourse-graphs/page/bTMUCrCnD)): the agent signs in as the space account, but the database makes its session read-only. It was decided at the 2026-11-10 Sync / Protocol Product meeting. The session is handed over through `mcp-session-access` (the [session handoff spec](https://roamresearch.com/#/app/discourse-graphs/page/kPg_0_-lh)).
- **Coverage.** Retrieval covers every synced discourse node the space account can read under its current access, including shared nodes that were never imported into the client.
- **Node shape.** Nodes come back as `DbCrossAppNode`s (the shared node format from [ENG-2091](https://linear.app/discourse-graphs/issue/ENG-2091)), identified by `rid` (global node ID). They reuse discovery's converters and its `{ nodes, spaces }` envelope. Node types are identified by type `rid`.
- **Search is semantic.** It reuses the stored embeddings through one new search RPC (database function), with type filtering and no relevance cutoff.

## Capabilities

### New Capabilities

- `discourse-retrieval`: **what the API's four operations return.** Covers which nodes are eligible, node payloads, semantic search, type discovery and one-hop discourse context.
- `headless-retrieval-api`: **how callers reach those operations.** Covers the HTTP routes, session auth, the response envelope and the versioned contract.
- `discourse-mcp`: **how agent clients reach the API.** Covers four tools that pass API results through, plus setup and distribution.
- `agent-read-access`: **the session an agent holds.** It is handed over by the plugin, reads with the space account's current access, and the database keeps it read-only.

### Modified Capabilities

- None. The repository has no OpenSpec capability specs yet.

## Out of scope for v0

- A hosted MCP and ChatGPT support. ChatGPT can't launch a local MCP; a hosted MCP can later wrap the same API.
- Option B, a separate agent account.
- Writes, candidate nodes, non-discourse content, canvas functions, and attachment contents.
- Multi-hop traversal, re-embedding, pagination, relevance thresholds, and imported-only filtering.
- Keyword or hybrid search. It's proposed for after v0, adapting [Supabase's hybrid search recipe](https://supabase.com/docs/guides/ai/hybrid-search) (design Decision 6).
- One session that spans several spaces.

## Impact

- **`packages/database`:**
  - `mcp_reader` (read-only database role);
  - a custom access token hook (assigns that role at sign-in);
  - an `EXECUTE` allowlist (which database functions the role may call);
  - the space login lock (stops a session from replacing the space login);
  - retrieval functions built on the discovery converters;
  - one semantic search RPC (database function).
- **`apps/website`:** the four API routes and their documentation.
- **A new MCP package** (`apps/mcp`, location proposed), published to npm.
- **Hosted Supabase settings:** the access token hook and the space login lock (design Decision 4).
- **Depends on `mcp-session-access`** (the [session handoff spec](https://roamresearch.com/#/app/discourse-graphs/page/kPg_0_-lh)) for the handoff, the `mcp_session` registry (list of handed-over sessions) and sign-out.
- **Builds on** [ENG-1985](https://linear.app/discourse-graphs/issue/ENG-1985) (database-to-node converter) and [ENG-2091](https://linear.app/discourse-graphs/issue/ENG-2091) (discovery returns shared nodes), both merged. They provide `dbNodeToCrossApp` (converts one node), `getSharedNodeByRid` (reads one node by ID) and `SharedNodeListing` (nodes plus their spaces).

## Open decisions

- Whether one agent should span several spaces.
- Michael hasn't confirmed reusing `CrossAppNode` (the shared node format) and `rid` (global node ID) for the agent API ([Roam block](https://roamresearch.com/#/app/discourse-graphs/page/SRa9xHk30)).
- No relevance or latency target is agreed, and the real-query evaluation set doesn't exist yet.
