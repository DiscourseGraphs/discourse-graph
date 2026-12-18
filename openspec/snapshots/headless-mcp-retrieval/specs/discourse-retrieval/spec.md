# Spec Delta

## Purpose

What the API's four retrieval operations return, whichever client calls them: which nodes are eligible, node payloads, semantic search, type discovery, and one-hop discourse context. All of it stays within the caller's current read access. The API exposes these operations over HTTP (`headless-retrieval-api`), and the MCP passes their results through (`discourse-mcp`).

## ADDED Requirements

### Requirement: Readable synced collection

All retrieval operations SHALL use already-synced discourse data readable by the caller's space account. Local import status and authorship SHALL NOT restrict that collection. Results MUST NOT imply that the returned nodes were imported into the client application.

#### Scenario: Readable but unimported node

- **GIVEN** a synced discourse node is readable by the caller, but was authored elsewhere and never imported into its client
- **WHEN** the caller fetches it or searches for it
- **THEN** the node is eligible for retrieval and search ranking
- **AND** the response does not claim the node was imported locally

#### Scenario: Unreadable node

- **WHEN** a caller requests a node it cannot read
- **THEN** retrieval returns neither the node's content nor its metadata

### Requirement: Nodes and types are identified by rid

Every operation SHALL identify a node by its `rid` (global node ID), and a node type by the type's `rid`. Type filters SHALL take type `rid`s. Types with the same name in different spaces SHALL stay separate.

#### Scenario: Same-named types in two spaces

- **GIVEN** two readable spaces each define a type named "Claim"
- **WHEN** the caller discovers node types
- **THEN** it sees two types with different `rid`s

### Requirement: Full node text

Getting a readable node SHALL return its `rid` (global node ID), title, type and provenance (see "Readable type and provenance"), and its full synced text body. The body SHALL be the stored synced text, not content fetched live from the client application. Attachment downloads and file contents SHALL stay outside this operation.

#### Scenario: Get a node with body text and attachment links

- **WHEN** a caller fetches a readable synced node whose text links to an attachment
- **THEN** it receives the required node fields and the full stored text, including the source links in that text
- **AND** the response doesn't download or embed the attachment's file contents

### Requirement: Readable type and provenance

Every node an operation returns SHALL carry its type and its provenance in readable form:

- its type, as the type's `rid` and name (for example "Claim");
- the author's name;
- the space's name, platform and URL;
- its created and modified times;
- a link to open it at the source when the platform has one (a Roam page URL), or else its file path (an Obsidian vault path).

#### Scenario: Readable type and author

- **GIVEN** a readable Claim node written by Trang in the "Lab" space
- **WHEN** a caller fetches it
- **THEN** the response names the type "Claim", the author "Trang" and the space "Lab", alongside the type's `rid`

### Requirement: Semantic search over existing embeddings

Search SHALL rank nodes by semantic similarity using the stored embeddings, without re-embedding. Sync embeds every node's title, on both platforms. Roam also embeds the description with the title when a node has one. Bodies aren't embedded on either platform, so matching covers titles (and Roam descriptions), not full bodies. V0 SHALL NOT require keyword matching or hybrid ranking.

#### Scenario: Matching by meaning

- **WHEN** a caller submits a query, and eligible nodes have current embeddings
- **THEN** a node can rank even when its title lacks the query's exact words

#### Scenario: Titles on both platforms

- **GIVEN** a node whose titles both match the query's meaning
- **WHEN** the caller searches
- **THEN** both nodes can rank

#### Scenario: Existing title-plus-description embedding

- **GIVEN** a readable Roam node has an embedding generated from its title and description
- **WHEN** the caller searches
- **THEN** that embedding contributes to ranking

#### Scenario: Body-only changes

- **GIVEN** the title, description, permissions and filters are unchanged
- **WHEN** only a node's full synced body changes
- **THEN** the node's search ranking doesn't change

### Requirement: Search result fields

Each search result SHALL contain the node's `rid` (global node ID), title, type and provenance, plus a short excerpt and a relevance score, but not the full body. Results SHALL be ordered by relevance.

#### Scenario: Result fields

- **WHEN** a search returns results
- **THEN** each result has those fields, and the results are ordered by score

### Requirement: Bounded search without a relevance cutoff

Search SHALL default to 10 results and accept a limit from 1 to 30. A limit outside that range SHALL be rejected. V0 SHALL NOT paginate. Search SHALL NOT discard eligible nodes because their relevance is low. An empty result SHALL mean that no searchable nodes meet the access and type constraints.

#### Scenario: Default and explicit limits

- **GIVEN** at least 30 eligible searchable nodes
- **WHEN** the caller searches without a limit, and then with a limit of 20
- **THEN** the responses contain 10 results and 20 results
- **AND** neither response offers a continuation page

#### Scenario: Weak matches

- **GIVEN** three eligible searchable nodes that match the query weakly, and a limit of 10
- **WHEN** the caller searches
- **THEN** all three are returned in relevance order

#### Scenario: Limit above the maximum

- **WHEN** a request asks for more than 30 results
- **THEN** it is rejected as an invalid request

#### Scenario: Empty eligible collection

- **WHEN** no searchable nodes meet the caller's access and type constraints
- **THEN** search returns an empty result

### Requirement: Readable type discovery and filtering

Type discovery SHALL return type `rid`s (global type IDs) and names, only for types present on nodes the caller can currently read. That includes types on shared nodes. Search SHALL accept one or more type `rid`s and match any of them. Without a filter, search SHALL cover all eligible types.

#### Scenario: Discover types from readable nodes

- **GIVEN** type A is on a readable shared node, and type B is only on unreadable nodes
- **WHEN** the caller discovers node types
- **THEN** type A is listed and type B is not

#### Scenario: Multiple selected types

- **WHEN** the caller searches with types A and B selected
- **THEN** every result has type A or B, and is readable by the caller

#### Scenario: No type filter

- **WHEN** the caller searches without a type filter
- **THEN** no eligible node is excluded because of its type

### Requirement: One-hop discourse context

Discourse context SHALL return the incoming and outgoing explicit discourse relationships of a readable node. Each relationship SHALL give:

- its type;
- its direction relative to the requested node;
- the connected node's `rid` (global node ID), title, type (`rid` and name), author name and space name.

Both endpoints MUST be readable. Ordinary backlinks SHALL be excluded. Connected bodies SHALL be retrieved separately, through get-node. A single call SHALL NOT go past one hop.

#### Scenario: Incoming and outgoing relationships

- **GIVEN** readable nodes A and B have an explicit relationship from A to B
- **WHEN** the caller requests discourse context for A, and then for B
- **THEN** the relationship is outgoing for A and incoming for B, each with the connected node's summary

#### Scenario: Inaccessible endpoint and ordinary backlink

- **GIVEN** readable node A has an explicit relationship to unreadable node B, and an ordinary backlink from readable node C
- **WHEN** the caller requests A's discourse context
- **THEN** neither the relationship to B nor the backlink from C is returned

#### Scenario: Repeated one-hop calls

- **GIVEN** readable nodes A, B and C have relationships from A to B and from B to C, and none from A to C
- **WHEN** the caller requests A's discourse context
- **THEN** the call doesn't traverse B to return C
- **AND** a later request for B's discourse context returns the relationship to C
