Feature: Read-only role of handed-over MCP sessions
  User story:
  * As a user who hands a session over to an MCP
  * I want the database to give that session the mcp_reader role, and to refuse it any write
  * So that an agent holding it cannot change my graph, even if the access token hook is off

  Acceptance criteria:
  * A handed-over session gets mcp_reader on its first refresh after registering, and on every later refresh
  * Plugin sessions keep authenticated, on sign-in and on refresh
  * A handed-over session can't upload files; the plugin session can
  * A handed-over session whose token still names authenticated is refused every request and file write
  * Its token from before it registered stands in for the tokens it gets while the hook is off

  Background:
    Given the database is blank
    And the user user1 opens the Roam plugin in space s1
    And a new session of space s1 registers itself as "Laptop MCP"

  Scenario: A handed-over session gets mcp_reader on refresh
    Then the session registered as "Laptop MCP" had a token with role authenticated before it registered
    And the session registered as "Laptop MCP" has a token with role mcp_reader
    When an MCP refreshes the session registered as "Laptop MCP" with its refresh token
    Then the session registered as "Laptop MCP" has a token with role mcp_reader

  Scenario: Plugin sessions keep authenticated
    Then a user logged in space s1 has a token with role authenticated, also after a refresh

  Scenario: A handed-over session can't write files
    Then the session registered as "Laptop MCP" is refused uploading a file
    And a user logged in space s1 can upload a file

  Scenario: A handed-over session without mcp_reader is refused every request
    Then the pre-registration token of "Laptop MCP" is refused reading my_spaces
    And the pre-registration token of "Laptop MCP" is refused calling create_secret_token with '{"v_payload": {}}'
    And the pre-registration token of "Laptop MCP" is refused uploading a file
    And a user logged in space s1 can call create_secret_token with '{"v_payload": {}}'
    And a user logged in space s1 can upload a file
