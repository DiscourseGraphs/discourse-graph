# Spec Delta

## Purpose

The session an agent holds. A plugin hands it over, it reads the space's synced discourse graph with the space account's current access, and the database keeps it read-only. This follows Option A2 ([decision](https://roamresearch.com/#/app/discourse-graphs/page/guIcK3Z9M)): the agent signs in as the space account, but its session can't write.

## ADDED Requirements

### Requirement: Session handed over through `mcp-session-access`

The MCP SHALL use a session that a plugin handed over and registered through `mcp-session-access` (the [session handoff spec](https://roamresearch.com/#/app/discourse-graphs/page/kPg_0_-lh)). No website session or agent-management page SHALL be required. The MCP SHALL NOT receive the space login, which is the credential plugins use to sign in.

#### Scenario: Connect from either platform

- **WHEN** a user runs the connect command in a signed-in Roam or Obsidian client
- **THEN** the plugin shows a bundle for a new, registered session of that client's space account
- **AND** the plugin's own session is unchanged

### Requirement: Per-space principal

The system SHALL treat the space account whose session was handed over as the principal, meaning the identity whose access is used. Retrieval SHALL use that account's readable collection. It SHALL NOT combine the access of other space accounts that the same person uses. Reading another space's synced but unpublished nodes SHALL require a bundle from that space.

#### Scenario: Another space's private synced nodes

- **GIVEN** a person uses spaces A and B, and a node in B is not readable by A's space account
- **WHEN** an agent uses a bundle from space A
- **THEN** it cannot retrieve the node in B

#### Scenario: Accessible shared node

- **GIVEN** a node from another space is readable by the space account through sharing
- **WHEN** the agent retrieves that node
- **THEN** the node is returned, even though the space account didn't import or author it

### Requirement: Current permissions

The system SHALL evaluate retrieval against the space account's current read permissions.

- Removing access SHALL stop later retrieval of the affected data.
- Adding access SHALL make the affected synced data eligible.

Neither change SHALL require a new bundle.

#### Scenario: Permissions change after handoff

- **WHEN** a space account gains access to node A and loses access to node B after a bundle is handed over
- **THEN** later requests with that bundle can retrieve A and cannot retrieve B

### Requirement: Session sign-out

The MCP SHALL be able to sign its own session out. A signed-out session SHALL NOT refresh. A session token the MCP already holds MAY stay valid until it expires, which is up to one hour.

#### Scenario: Signed-out session

- **WHEN** a handed-over session is signed out
- **THEN** the MCP cannot refresh it
- **AND** requests fail once its current session token expires

### Requirement: The database refuses writes from handed-over sessions

The database SHALL refuse every create, modify or delete made with a handed-over session, whichever client makes it. That includes calls to write functions. The session SHALL keep the space account's read access, and plugin sessions SHALL keep their permissions. Missing or expired sessions SHALL NOT authorize retrieval.

#### Scenario: Write made outside the MCP's tools

- **GIVEN** a process holds a handed-over session, and the space account can edit a node
- **WHEN** the process modifies the node, or calls a write function, directly with that session
- **THEN** the database refuses it
- **AND** the node remains unchanged

#### Scenario: Plugin session keeps write access

- **GIVEN** a plugin has handed over a session
- **WHEN** the plugin writes with its own session
- **THEN** the write succeeds

#### Scenario: Unauthenticated retrieval

- **WHEN** a retrieval request has a missing or expired session
- **THEN** no discourse data is returned

### Requirement: Handed-over sessions cannot replace the space login

A handed-over session SHALL NOT be able to replace the space login, which is the credential plugins use to sign in, using only its session token.

#### Scenario: Agent tries to replace the space login

- **WHEN** a process asks Supabase Auth to set a new space login, using a handed-over session token
- **THEN** Supabase Auth refuses the request
- **AND** the space's plugins still sign in with the existing space login
