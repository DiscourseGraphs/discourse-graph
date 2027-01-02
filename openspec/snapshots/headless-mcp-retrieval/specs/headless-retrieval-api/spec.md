# Spec Delta

## Purpose

How callers reach the retrieval operations: HTTP routes, session auth, the response envelope and the versioned contract. The MCP calls the API on behalf of agent clients. What the operations return is specified in `discourse-retrieval` (retrieval behavior).

## ADDED Requirements

### Requirement: Four retrieval operations

The system SHALL provide an HTTP API for four operations: get-node, search-nodes, discover-node-types and get-discourse-context. These operations SHALL follow the `discourse-retrieval` (retrieval behavior) contract. The API SHALL be the only retrieval backend for the MCP.

#### Scenario: MCP calls each operation

- **WHEN** the MCP calls each of the four operations with a valid session token
- **THEN** each operation applies the shared retrieval and authorization rules
- **AND** no other retrieval path is required

### Requirement: Response envelope

Every API response SHALL carry a request ID, plus either `data` or an error object with a stable code and a safe message. An error SHALL NOT be returned as an empty `data` collection.

#### Scenario: Failed request

- **WHEN** an operation fails
- **THEN** the response has a request ID and an error object, with a stable code and a message that doesn't expose internals
- **AND** the response has no `data`

### Requirement: Authenticated sessions

The API SHALL accept a valid session token for a space account. It SHALL reject missing, invalid and expired tokens, and SHALL NOT store tokens between requests. The API SHALL expose only read operations. Read-only access for agent sessions is enforced by the database, as specified in `agent-read-access` (the agent's session).

#### Scenario: Missing or expired token

- **WHEN** a request carries no token, or an expired one
- **THEN** the API rejects it as unauthenticated, and returns no discourse data

### Requirement: Versioned contract

The API SHALL serve its operations under a version prefix such as `/api/internal/v1`. Changes within a version SHALL be additive. A breaking change SHALL ship under a new version, alongside the old one.

#### Scenario: An installed MCP after a server change

- **GIVEN** an installed MCP built against `/api/internal/v1`
- **WHEN** the website deploys a change within `/api/internal/v1`
- **THEN** the installed MCP's requests keep working

### Requirement: Headless retrieval after setup

After handoff and sync, the API SHALL work without Roam or Obsidian open. Responses SHALL come from the database's synced state.

#### Scenario: Source application is closed

- **GIVEN** a user has synced nodes and a session token
- **WHEN** Roam and Obsidian are closed, and a caller calls the API
- **THEN** eligible synced data is returned
