Feature: MCP session registry
  User story:
  * As a plugin user
  * I want each session handed over to an MCP to be recorded with a label
  * So that later steps can find, restrict and sign out those sessions

  Acceptance criteria:
  * Registering records the caller's own session ID, its space account and the label
  * A session can register only once
  * A space account sees only its own registered sessions
  * Clients cannot write registry rows directly
  * Clients without a login cannot register
  * A registry row disappears when its session signs out

  Background:
    Given the database is blank
    And the user user1 opens the Roam plugin in space s1
    And the user user2 opens the Roam plugin in space s2

  Scenario: Registering records the caller's own session
    When a new session of space s1 registers itself as "Laptop MCP"
    Then the registry should hold the session registered as "Laptop MCP" for space s1
    And the session registered as "Laptop MCP" fails to register again as "Other MCP"

  Scenario: A space sees only its own registered sessions
    When a new session of space s1 registers itself as "Laptop MCP"
    And a new session of space s1 registers itself as "Desktop MCP"
    And a new session of space s2 registers itself as "Work MCP"
    Then a user logged in space s1 should see 2 mcp_session in the database
    And a user logged in space s2 should see 1 mcp_session in the database

  Scenario: Clients cannot write the registry directly
    When a new session of space s1 registers itself as "Laptop MCP"
    Then a user logged in space s1 is refused the insert privilege on mcp_session with '{"session_id": "00000000-0000-0000-0000-000000000000", "account_id": "00000000-0000-0000-0000-000000000000", "label": "planted"}'
    And a user logged in space s1 is refused the update and delete privileges on mcp_session
    And an anonymous client gets a permission error calling register_mcp_session with '{"label": "anonymous MCP"}'

  Scenario: A registry row disappears when its session signs out
    When a new session of space s1 registers itself as "Laptop MCP"
    And the session registered as "Laptop MCP" signs itself out
    Then a user logged in space s1 should see 0 mcp_session in the database
