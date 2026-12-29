# Spec Delta

## Purpose

This spec covers how agent clients reach the retrieval API: through one local MCP that works with both Roam and Obsidian. The MCP runs on the user's machine, using a session the plugin hands over. Its four tools pass the API's results through unchanged.

## ADDED Requirements

### Requirement: Tools are thin clients of the API

The MCP SHALL expose tools for get-node, search-nodes, discover-node-types and get-discourse-context, and no other tools.

Each tool SHALL call exactly one operation of the retrieval API (`headless-retrieval-api`) and SHALL return that operation's result. If the operation fails, the tool SHALL return a tool error with the same code.

The MCP SHALL NOT read the database or call an embedding service itself.

#### Scenario: Tool discovery

- **WHEN** an agent client lists the MCP's tools
- **THEN** it sees exactly the four retrieval tools, each with its input definition and a read-only annotation

#### Scenario: API error

- **WHEN** the API returns an error for a tool call
- **THEN** the tool returns an error with the same code, not an empty result

#### Scenario: API unreachable

- **WHEN** the API can't be reached
- **THEN** the tool returns a dependency error

#### Scenario: Agent asks the MCP to modify a node

- **WHEN** an agent asks the MCP to modify a node
- **THEN** no MCP tool can perform the modification

### Requirement: Distribution and setup

The MCP SHALL install from npm. It SHALL take the bundle through a connect step, which stores the session outside the agent client's configuration.

It SHALL also:

- persist every rotated refresh token;
- refuse to run a second process for the same connection;
- refuse to start when its session lacks `mcp_reader`, the read-only database role.

#### Scenario: Connect stores the session locally

- **WHEN** a user runs the connect step with a bundle
- **THEN** the session is stored in a local state file that only the user can read
- **AND** the agent client's configuration holds no token

#### Scenario: Restart after a refresh

- **GIVEN** the MCP has refreshed its session at least once
- **WHEN** the agent client restarts the MCP
- **THEN** the MCP resumes with the latest refresh token

#### Scenario: Second process for one connection

- **WHEN** a second MCP process starts for a connection that is already running
- **THEN** it exits with a clear error and doesn't refresh the session

#### Scenario: Read-only role missing

- **WHEN** the MCP's session token doesn't carry `mcp_reader`, the read-only database role
- **THEN** the MCP refuses to start, and reports a project configuration error

### Requirement: Supported agent clients

V0 SHALL document setup for Claude Desktop, Claude Code and Codex. All four operations SHALL work in each of them with Roam and Obsidian closed. ChatGPT isn't supported, because it can't launch a local MCP.

#### Scenario: Validate each client

- **GIVEN** synced readable data, and a bundle from the supported handoff
- **WHEN** setup and tool execution are validated separately in Claude Desktop, Claude Code and Codex, with Roam and Obsidian closed
- **THEN** each client launches the MCP and completes all four retrieval operations
