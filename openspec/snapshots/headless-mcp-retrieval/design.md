# Design

## Context

These facts from `origin/main` shape the design.

**Identity and data**

- **Space accounts.** Each plugin signs in as its space's account using the **space login**, a random secret stored in the plugin (`signInWithPassword` in `packages/database/src/lib/contextFunctions.ts`). There are no personal user accounts yet.
- **Session handoff.** `mcp-session-access` (the [session handoff spec](https://roamresearch.com/#/app/discourse-graphs/page/kPg_0_-lh)) lets the plugin use the space login to open one extra session, and hand that session's refresh token to the MCP. The MCP stores only that session, never the space login. Each handed-over session is recorded in `mcp_session` (list of handed-over sessions). None of this is in the repo yet.
- **Concepts and content.**
  - `Concept` (the node, type and relation table) holds node instances, schemas and relations, flagged by `is_schema` and `is_relation`.
  - `Content` (the text table) joins it on `(space_id, source_local_id)`. Its variants are `direct` (title), `direct_and_children`, `direct_and_description` (title plus description) and `full` (body).
- **Readability.** The `my_*` views (views filtered to what the caller can read), and helpers such as `in_space` and `can_view_specific_resource`, express read access.

**Discovery and embeddings**

- **Discovery.** [ENG-2091](https://linear.app/discourse-graphs/issue/ENG-2091) made discovery return shared nodes.
  - `packages/database/src/lib/sharedNodes.ts` returns a `SharedNodeListing`: `{ nodes, spaces }` of `DbCrossAppNode` (shared node format).
  - `getSharedNodeByRid` (reads one node by ID) reads one readable node by `rid` (global node ID).
  - `dbToCrossAppConverters.ts` converts nodes, node types and relations into that format.
  - Neither the listing nor the converter includes `content.full` (the body); import fetches it separately.
- **Embeddings.** `embedding.sql` stores 1536-dimension `text-embedding-3-small` vectors, each with an `obsolete` flag.
  - `match_content_embeddings` (the existing semantic search query) applies a similarity threshold and has no type filter.
  - Sync embeds every node's title (`direct`), on both platforms. Roam embeds the title plus description instead (`direct_and_description`) when a node has a description. No platform embeds the body (`full`).
  - The website embeds text with the team's OpenAI key (`/api/embeddings/openai/small`).

**Database access controls**

- **Row-level security.** 58 of the 62 row-level security policies have no `TO` clause, so they apply to every database role. The other four are `TO authenticated` on `storage.objects` (file storage), which retrieval doesn't read. Table grants go to `authenticated` (the signed-in role) and `service_role`. `anon` holds `SELECT` on `Space`, the contributor tables and the `my_*` views, ahead of public access ([ENG-1837](https://linear.app/discourse-graphs/issue/ENG-1837)).
- **Function privileges.** Every function is granted explicitly. `authenticated` gets every new function by default, and `anon` gets only a listed set of read-only functions. `packages/database/doc/security_model.md` gives the rules and the heuristic for granting new functions. Some write functions are `SECURITY DEFINER` (they run as their owner, not as the caller), such as `create_secret_token` and `accept_group_invitation`. Each is granted to `authenticated` only.
- **Auth settings.** `config.toml` sets `jwt_expiry = 3600` (a session token lasts one hour). The custom access token hook is commented out.

## Goals / Non-Goals

**Goals:**

- One retrieval service: every client, the MCP included, goes through the API.
- Reuse existing data, vectors, converters and access rules.
- The database enforces the agent session's read-only access, not the MCP.
- Sync gaps are reported as errors, never as partial content.

**Non-Goals:**

- A new identity system.
- A hosted MCP.
- A second embedding pipeline.
- Attachment access.
- Auditing.

## Decisions

### 1. The API is the retrieval service; the MCP is its client

```mermaid
flowchart LR
  plugin["Roam / Obsidian plugin"] -- "connect command:<br/>bundle with refresh token, shown once" --> connect["mcp connect<br/>(one-time CLI step)"]
  connect -- "saves the session" --> state[("Local state file")]
  agent["Agent client<br/>Claude Desktop, Claude Code, Codex"] -- "stdio" --> mcp["Local MCP"]
  state --- mcp
  mcp -- "HTTPS + session token" --> api["Retrieval API<br/>apps/website /api/internal/v1"]
  api --> fns["Retrieval functions<br/>packages/database"]
  fns --> db[("Supabase Postgres<br/>row-level security")]
  api -- "search text only" --> emb["OpenAI embeddings API<br/>turns query text into a vector"]
```

OpenAI here is only the embeddings service that turns a search query into a vector, the same one sync already uses. It isn't ChatGPT, which stays unsupported.

Each capability spec covers one layer:

```mermaid
flowchart TB
  agent["Agent client"] --> tools
  subgraph mcpLayer["discourse-mcp: how agent clients reach the API"]
    tools["Four MCP tools<br/>pass API results through"]
  end
  subgraph apiLayer["headless-retrieval-api: how callers reach the operations"]
    routes["API routes<br/>HTTP, auth, envelope, versioning"]
  end
  subgraph coreLayer["discourse-retrieval: what the operations return"]
    core["Retrieval functions<br/>packages/database"]
  end
  tools --> routes --> core
  session["agent-read-access:<br/>the read-only session the MCP holds"] -.-> tools
```

- **The API holds all retrieval logic.** It is four routes in `apps/website`. They call `packages/database` functions with the caller's session, so row-level security applies.
- **The MCP** holds a session and maps each tool to one API call. It never reads the database or calls the embeddings service.

**The contract is `/api/internal/v1`** (the versioned route prefix).

- Installed MCP copies can't be force-updated, so `/api/internal/v1` changes only additively, and a breaking change needs `/api/internal/v2`.
- Schema, query and converter fixes behind the API ship by deploying the website, without an MCP release.

**Alternatives:**

- **The MCP reads the database directly.**
  - Installed copies would then depend on view shapes, and every fix would need an MCP release.
  - The MCP would bundle database code and call an embedding route outside the API's auth.
  - The API and the MCP would be two adapters to keep in parity.
- **A hosted MCP in `apps/website` (the 2026-09-25 version).** It reaches ChatGPT but needs a hosted credential store. The 2026-11-10 meeting chose a local MCP. A hosted MCP can still wrap this API later.

### 2. Reuse the discovery read path

The API's routes call TypeScript functions in `packages/database`. These build on Sid's discovery code from [ENG-2091](https://linear.app/discourse-graphs/issue/ENG-2091):

- **Get-node** calls `getSharedNodeByRid` (reads one node by ID), then fetches the `full` Content (the body) the way import does.
- **Type discovery** reads node types from readable node instances and labels them with `dbNodeSchemasToCrossApp` (converts node types).
- **Discourse context** finds the readable relation instances that touch the node.
  - Candidates come from `refs`, the list of referenced IDs.
  - Direction comes from the `source` and `destination` keys of `reference_content` (the relation's endpoint map).
  - Relations are converted with `dbRelationsToCrossApp` (converts relations).

Only search needs a new RPC (database function); see Decision 6.

**Alternative (2026-09-25 version):** four new RPCs, which would duplicate the converters.

### 3. Hand over a session through `mcp-session-access`

`mcp-session-access` (the [session handoff spec](https://roamresearch.com/#/app/discourse-graphs/page/kPg_0_-lh)) defines the handoff:

- **Handoff.**
  1. The plugin opens a new session for the space account, using a second client that neither persists nor auto-refreshes.
  2. It registers the session with `register_mcp_session(label)`.
  3. It shows the bundle once: Supabase URL, anon key, space ID and refresh token. It keeps no copy.
- **Registry.** `mcp_session` (list of handed-over sessions) records the session ID (taken from the caller's own token), the label, the space account and the creation time.
- **Sign-out.** The holder can sign itself out with local scope (only its own session). Per-session sign-out from the plugin is proposed for right after v0.
- **Emergency switch.** Until then, the cut-off is to sign out every other session of the space account. That also signs out the other plugin instances, which sign back in with the space login.
- **Who can connect.** Any plugin user of the space.

**Tokens.** Two tokens are involved:

- the **session token** is the session's short-lived access token, the one the API takes;
- the **refresh token** renews the session token, and it rotates on every use.

The bundle carries only the refresh token. So the holder's first session token comes from a refresh, and it already carries `mcp_reader` (read-only database role; Decision 4). The plugin discards the `authenticated` session token it used to register.

**Alternative (2026-09-25 version):** Option B, a separate agent account for each grant, with a credential issued from a website page. The 2026-11-10 meeting judged its security gain marginal for the extra work.

### 4. The database makes handed-over sessions read-only (A2)

Under Option A2 ([decision](https://roamresearch.com/#/app/discourse-graphs/page/guIcK3Z9M)), the agent signs in as the space account, but the database makes its session read-only. The session token also works against Supabase directly, outside the API, so the database is what enforces read-only.

**The hook.** A custom access token hook (a database function Supabase calls on every token issue and refresh) checks the token's `session_id`. When the session is in `mcp_session` (list of handed-over sessions), it sets the token's `role` claim to `mcp_reader` (read-only database role; name proposed). Other sessions keep `authenticated`.

**The role.** `mcp_reader`:

- is granted to `authenticator` (the role Supabase's REST layer logs in as), so requests can switch to it;
- has `SELECT` on the tables and views retrieval reads, and no `INSERT`, `UPDATE` or `DELETE`;
- has `EXECUTE` only on an allowlist: the search RPC, plus the access helpers that the policies and views call.

**Granting functions.** The default privileges don't cover a new role, so `mcp_reader` starts with no `EXECUTE`. It gets an explicit allowlist: the search RPC, plus the existing helpers that the views and policies it reads call, such as `my_space_ids` and `my_accessible_resources`. The allowlist starts from `anon`'s read-only set, which public access already uses. Postgres checks a function called inside a view or policy against the querying role, so a missing grant fails the read with a permission error ([security model](https://github.com/DiscourseGraphs/discourse-graph/blob/main/packages/database/doc/security_model.md), rules 1-2). A new read function that retrieval reaches needs a grant to `mcp_reader` too. Plugin and sync grants don't change.

A test lists every function `mcp_reader` can execute and compares the list with the allowlist. Policies without a `TO` clause cover `mcp_reader`, so its reads follow the space account's current access.

**Supabase Auth requests aren't covered by the role.** A handed-over session could ask Auth to replace the space login, which would lock out the plugins and let it open sessions that can write. This change turns on the **space login lock** (`secure_password_change` and "require current password"), which refuses that without the current space login. A session could also sign out the plugins' sessions; the plugins just sign back in, and signing out the handed-over session ends it.

**A switched-off hook fails open.** Handed-over sessions would then get `authenticated`. The MCP refuses to start unless its session token carries `mcp_reader`, which catches a misconfigured project at setup.

**Revocation waits for token expiry.** Sign-out stops refresh, but the current session token stays valid for up to `jwt_expiry` (session token lifetime, 3600 s). The 2026-11-10 meeting accepted this.

**Alternative: plain Option A** (the agent signs in as the space account, with read-only enforced only in the MCP's tools). Any process holding the bundle could then write. The 2026-11-10 meeting chose A2 because the threat is overeager agent harnesses that bypass the MCP.

### 5. Nodes are CrossApp nodes, identified by `rid`

**Identifiers**

- **Nodes.** A node's ID is its `rid` (global node ID), built by `spaceUriAndLocalIdToRid`.
  - For an `http` space URI, it's `<space URI>/<localId>`.
  - Otherwise, it's `orn:<platform>.note:…/<localId>`.
  - Look nodes up by space and `localId`, never by `localId` alone.
- **Types.** A type's ID is its `rid`, from `getNodeTypeRid`, never the space-relative `nodeType`. Type filters take type `rid`s, and same-named types in different spaces stay separate.

**Payload**

- **Envelope.** Each operation returns `DbCrossAppNode`s (shared node format) in discovery's `{ nodes, spaces }` envelope.
- **Extra fields.** `DbCrossAppNode` carries IDs, not names, so each node also gets:
  - `type`: `{ rid, name }`, with the name from `dbNodeSchemasToCrossApp` (converts node types);
  - `author`: `{ name }`, from `PlatformAccount.name` through `my_accounts` (accounts the caller can see), because `authorId` is the platform's internal account ID;
  - `sourceUrl` for Roam nodes, built as `<graph URL>/page/<uid>`, or `sourcePath` for Obsidian nodes, from the `filePath` in the title row's metadata, since an Obsidian note has no stable web URL.

  Search also adds a `score` and an `excerpt`. There's no separate agent node type.

- **Title and body.** The title is `content.direct`. Get-node adds `content.full` (the body) as stored text or markdown, never rendered HTML.
- **Links and assets.** Source links stay as text. Assets aren't fetched, and no storage URLs are minted.
- **Provenance.** It's the author's name, the space's name, platform and URL (from the `spaces` entry), the created and modified times, and the source link or path. Nothing implies the node exists in the caller's vault.

**Gaps are errors**

- **Listings and search** skip rows the converter can't convert, as discovery does.
- **Get-node doesn't skip:**
  - `getSharedNodeByRid` (reads one node by ID) returns `null` for a missing or unreadable node, which maps to `not_found`.
  - A conversion failure or a missing body maps to `content_unavailable`.
- A stored empty body is not a missing row.

**Alternative (2026-09-25 version):** an agent-specific payload keyed by `Concept.id` (internal database row ID), which no plugin uses. It would give each node a second identity.

### 6. Semantic search through one new RPC

**Embedding the query.** The API embeds the query on the server with `text-embedding-3-small` at 1536 dimensions. It uses the OpenAI client that `/api/embeddings/openai/small` builds inline today, extracted into a shared helper. Embedding happens only after the API has authenticated the caller. The MCP doesn't call the embedding route.

**The search RPC** (`SECURITY INVOKER`, so it runs as the caller) takes the query vector, optional type `rid`s and a limit. It:

- joins the current, non-obsolete `direct` (title) and `direct_and_description` (title plus description) embeddings of readable node instances;
- keeps each node's best similarity, once;
- applies authorization, the type filter and deduplication before the limit;
- sorts by similarity, then by `rid`;
- has no similarity threshold, so negative similarities stay eligible.

`score` is the cosine similarity. `match_content_embeddings` (the existing semantic search query) stays unchanged.

**Other behavior**

- Nodes without a usable embedding are absent from search, but the other operations still reach them.
- Embedding failures are errors, not empty results.

**The excerpt** is the first 300 Unicode code points of the body (`content.full`). When the body is missing, it falls back to `content.direct` (the title). The excerpt isn't evidence that the body matched.

**Proposed for after v0: hybrid search.** Adapt [Supabase's hybrid search recipe](https://supabase.com/docs/guides/ai/hybrid-search). The recipe is a SQL function to copy, not a built-in. It:

- ranks rows by keyword (`websearch_to_tsquery`) and by vector similarity;
- merges the two rankings with Reciprocal Rank Fusion.

Here it would need two schema additions on `Content` (the text table): a generated full-text column and a GIN index. The search RPC would gain a keyword list and a fusion step. The `/api/internal/v1` search route keeps its inputs, so this is an additive change. Exact words such as names, acronyms and titles would then rank well even when the embedding misses them.

### 7. One-hop discourse context

Return each readable relation instance that touches the node, with:

- its `rid` (global node ID);
- its type;
- its direction;
- a summary of the connected node.

Rules:

- The relation, its type and both endpoints must be readable. Relations are read through `my_concepts` (filtered to what the caller can read) with the caller's session, so an unreadable relation never comes back. Drop a relation whose type or endpoint the caller can't read before converting it, because `dbRelationsToCrossApp` throws on a missing endpoint instead of skipping it.
- Keep relations distinct even when they share a label.
- A self-link appears as both incoming and outgoing.
- Don't follow ordinary backlinks, and don't go past one hop.

### 8. API contract

| API route                                  | MCP tool                | Input                                       |
| ------------------------------------------ | ----------------------- | ------------------------------------------- |
| `GET /api/internal/v1/nodes/{rid}`         | `get_node`              | node `rid`                                  |
| `POST /api/internal/v1/nodes/search`       | `search_nodes`          | query, optional type `rid`s, optional limit |
| `GET /api/internal/v1/node-types`          | `get_node_types`        | none                                        |
| `GET /api/internal/v1/nodes/{rid}/context` | `get_discourse_context` | node `rid`                                  |

`rid`s (global node IDs) contain `/` and `:`, so they go URL-encoded in the path.

**Each route does three things:**

1. It validates the session token with Supabase Auth, then builds a request-scoped client that acts as the caller. Nothing is held between requests.
2. It validates the input with the shared Zod schemas (typed input and output definitions).
3. It calls one `packages/database` function.

**Any session token is accepted.** The API accepts any valid space-account session token: a plugin's own session, or a handed-over one. The API exposes only reads, and the database keeps handed-over sessions read-only (Decision 4), so the API doesn't check the role.

**Zod schemas.** The input and output schemas live in `packages/database`, so the API and the MCP share them:

- the API validates requests with them;
- the MCP generates its tool input definitions from them.

**Response envelope.** Every response carries a request ID, plus either `data` or an error object with a stable code and a safe message.

**Internal reference.** A `README` next to the routes documents this contract for whoever maintains the MCP or the API. It isn't developer onboarding.

**Validation.** Reject the following with `invalid_request`:

- a blank query;
- a malformed `rid`;
- an explicitly empty type list;
- a limit outside 1-30.

The default limit is 10. Unknown type `rid`s match nothing.

**Error codes:**

| Code                  | HTTP status | When                                      |
| --------------------- | ----------- | ----------------------------------------- |
| `unauthenticated`     | 401         | Token is missing, invalid or expired      |
| `not_found`           | 404         | Node is missing or unreadable             |
| `content_unavailable` | 409         | Node lacks its body or can't be converted |
| `invalid_request`     | 422         | Input fails validation                    |
| `result_too_large`    | 422         | Response exceeds the budget               |
| `dependency_error`    | 503         | Database or embedding failure             |

The two 422 errors are told apart by the code in the envelope. Errors are never returned as empty results.

**Response budget.** A response is either complete or fails with `result_too_large`. The proposed budget is 1 MiB serialized, to be validated in each client.

**Logs** hold only the request ID, operation, duration, result count and error category. They never include the `Authorization` header (which carries the session token), the query text or node bodies.

### 9. The local MCP

**Tools.**

- Each tool calls exactly one API operation.
- It returns the API's result as structured content, plus a short text form.
- It turns API errors into tool errors with the same code. An unreachable API is a `dependency_error`.
- Every tool is annotated read-only.

**Runtime.** Logs go to stderr, because stdout carries the MCP protocol.

**Session**

- **Connect.** `npx @discourse-graphs/mcp connect --name <name>` does the following:
  - reads the bundle from stdin;
  - refreshes once and checks that the role is `mcp_reader` (read-only database role);
  - writes the session to `~/.discourse-graphs/mcp/<name>.json` with mode 0600.

  The client config then holds only the launch command and `--name`, never a token.

- **Refresh.** The MCP refreshes against Supabase Auth. It writes each rotated refresh token to the state file atomically, before using the new session token. If the state file is lost, the user connects again with a new bundle.
- **One process per connection.** A lock file next to the state file stops a second process. Two processes refreshing the same token can make Supabase revoke the session. A user with two clients connects each one with its own bundle and `--name`.

**Distribution and setup**

- **Package.** `@discourse-graphs/mcp` (name proposed), published to npm from `apps/mcp` with semver releases. Setup docs launch it with `npx -y @discourse-graphs/mcp@latest`.
- **Per-client setup** is documented for Claude Code (`claude mcp add`), Claude Desktop (`claude_desktop_config.json`) and Codex (`~/.codex/config.toml`). The docs also cover:
  - the risk that the state file can read everything the space can read, and that any process running as the user can read it;
  - one bundle per client;
  - search limits;
  - sync-gap errors;
  - that ChatGPT is unsupported.

## Risks / Trade-offs

- [The hook runs on every sign-in] → A failing hook blocks every token, including the plugins'. Keep it to one indexed lookup on `mcp_session`, return other claims unchanged, and test plugin sign-in and refresh with the hook on.
- [A switched-off hook fails open] → Handed-over sessions would get `authenticated`, which can write. The MCP's startup role check catches this. A harness that calls Supabase directly would still get a write-capable session.
- [A grant is missing from `mcp_reader`] → Retrieval fails or returns fewer rows. The API integration tests run every operation with a handed-over session, so as `mcp_reader`.
- [A new read function isn't granted to `mcp_reader`] → Retrieval fails with a permission error once a policy or view starts calling it. The allowlist test and the API integration tests catch this. Add `mcp_reader` to the security model's checklist for new functions.
- [The MCP depends on the website] → If the website is down, MCP retrieval fails with `dependency_error`, and every call takes one extra network hop. Accepted in exchange for one contract and server-side fixes.
- [`/api/internal/v1` is pinned by installed copies] → Change it only additively. A breaking change ships as `/api/internal/v2` alongside `v1`.
- [Session tokens that can write pass through the website] → The API accepts plugin sessions too. Routes only read, and the `Authorization` header stays out of logs. A leaked token stays valid until it expires, up to one hour.
- [The state file is readable by any process running as the user] → Accepted for v0, and stated in the setup docs.
- [One session reads one space] → A user with several spaces adds one MCP entry per space.
- [Search covers titles, not bodies] → Every node's title is embedded, and Roam nodes with a description match on that too. A query that matches only a node's body won't find it, on either platform. Document this in the MCP setup docs. Test correctness with deterministic vector fixtures, and tune relevance once real queries exist. Embedding more text needs a sync change and re-embedding, so it's out of v0.
- [Shared nodes look unfamiliar] → Label provenance as origin, and say that results reflect readable synced data, not local imports.

## Migration Plan

1. Land `mcp-session-access` (registry, handoff helper and connect command).
2. Add `mcp_reader`, the function allowlist and the access token hook, and turn on the space login lock. Enable the hook and the lock on the hosted project.
3. Add the retrieval functions and the search RPC through the declarative schema workflow. Existing RPCs and clients keep their behavior.
4. Deploy the API routes.
5. Build and publish the MCP.
6. Validate in Claude Desktop, Claude Code and Codex with Roam and Obsidian closed, then release to a limited cohort.
7. To roll back, deprecate the npm package, disable the routes and sign out the registered sessions. The additive role, functions and RPC can stay.
