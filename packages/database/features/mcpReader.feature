Feature: MCP reader role
  User story:
  * As a user who hands a session over to an MCP
  * I want that session to read what my space account reads, and to write nothing
  * So that an agent holding it cannot change my graph

  Acceptance criteria:
  * A session with the mcp_reader role reads the same rows as the space account's plugin session
  * mcp_reader can execute only the functions on its allowlist, and none of them writes
  * mcp_reader holds SELECT on the retrieval views and ResourceAccess, and no other privilege
  * The database refuses its node inserts, updates and deletes, and its calls to the functions that write
  * The plugin session keeps its write access

  Background:
    Given the database is blank
    And the user user1 opens the Roam plugin in space s1
    And the user user2 opens the Roam plugin in space s2
    And Document are added to the database:
      | $id | _space_id | _author_id | source_local_id | created    | last_modified |
      | d1  | s1        | user1      | ln1             | 2025/01/01 | 2025/01/01    |
      | d2  | s1        | user1      | ln2             | 2025/01/01 | 2025/01/01    |
      | d3  | s2        | user2      | ln3             | 2025/01/01 | 2025/01/01    |
    And Content are added to the database:
      | $id | _document_id | _space_id | _author_id | source_local_id | variant | scale    | text    | created    | last_modified |
      | c1  | d1           | s1        | user1      | ln1             | direct  | document | claim 1 | 2025/01/01 | 2025/01/01    |
      | c1f | d1           | s1        | user1      | ln1             | full    | document | claim 1 | 2025/01/01 | 2025/01/01    |
      | c2  | d2           | s1        | user1      | ln2             | direct  | document | claim 2 | 2025/01/01 | 2025/01/01    |
      | c2f | d2           | s1        | user1      | ln2             | full    | document | claim 2 | 2025/01/01 | 2025/01/01    |
      | c3  | d3           | s2        | user2      | ln3             | direct  | document | claim 3 | 2025/01/01 | 2025/01/01    |
      | c3f | d3           | s2        | user2      | ln3             | full    | document | claim 3 | 2025/01/01 | 2025/01/01    |
    And Concept are added to the database:
      | $id | name   | _space_id | _author_id | source_local_id | created    | last_modified | @is_schema | _schema_id | @literal_content | @reference_content |
      | k1  | Claim  | s1        | user1      | lk1             | 2025/01/01 | 2025/01/01    | true       |            | {}               | {}                 |
      | k2  | Claim2 | s2        | user2      | lk2             | 2025/01/01 | 2025/01/01    | true       |            | {}               | {}                 |
    And Concept are added to the database:
      | $id | name    | _space_id | _author_id | source_local_id | created    | last_modified | @is_schema | _schema_id | @literal_content | @reference_content |
      | n1  | claim 1 | s1        | user1      | ln1             | 2025/01/01 | 2025/01/01    | false      | k1         | {}               | {}                 |
      | n2  | claim 2 | s1        | user1      | ln2             | 2025/01/01 | 2025/01/01    | false      | k1         | {}               | {}                 |
      | n3  | claim 3 | s2        | user2      | ln3             | 2025/01/01 | 2025/01/01    | false      | k2         | {}               | {}                 |
    And FileReference are added to the database:
      | _space_id | source_local_id | filepath  | filehash | created    | last_modified |
      | s1        | ln1             | one.png   | h1       | 2025/01/01 | 2025/01/01    |
      | s1        | ln2             | two.png   | h2       | 2025/01/01 | 2025/01/01    |
      | s2        | ln3             | three.png | h3       | 2025/01/01 | 2025/01/01    |
    # Space s2 reads its own rows, and node ln1 of space s1 through a group.
    And user of space s1 creates group g1
    And user of space s1 adds space s2 to group g1
    And SpaceAccess are added to the database:
      | _account_uid | _space_id | permissions |
      | g1           | s1        | partial     |
    And ResourceAccess are added to the database:
      | _account_uid | _space_id | source_local_id |
      | g1           | s1        | ln1             |

  Scenario: An MCP session reads what the space account reads
    Then an MCP session of space s2 should read the same rows as its plugin session:
      | view               | rows |
      | my_spaces          | 2    |
      | my_concepts        | 3    |
      | my_contents        | 4    |
      | my_documents       | 2    |
      | my_accounts        | 3    |
      | my_file_references | 2    |
    And an MCP session of space s2 should embed the same rows as its plugin session:
      | view        | relationship         |
      | my_concepts | schema_of_concept    |
      | my_concepts | instances_of_schema  |
      | my_concepts | concept_in_relations |
      | my_concepts | concepts_of_relation |
      | my_concepts | content_of_concept   |
      | my_concepts | author_of_concept    |
      | my_contents | document_of_content  |
      | my_contents | author_of_content    |

  Scenario: mcp_reader holds only the privileges on its allowlist
    Then mcp_reader can execute only these functions:
      | function                             |
      | author_of_concept(my_concepts)       |
      | author_of_content(my_contents)       |
      | concept_in_relations(my_concepts)    |
      | concepts_of_relation(my_concepts)    |
      | content_of_concept(my_concepts)      |
      | document_of_content(my_contents)     |
      | everyone_uid()                       |
      | instances_of_schema(my_concepts)     |
      | mcp_guard()                          |
      | my_accessible_resources()            |
      | my_identity_accounts()               |
      | my_space_ids(SpaceAccessPermissions) |
      | my_user_accounts()                   |
      | schema_of_concept(my_concepts)       |
    And none of the functions mcp_reader can execute is declared volatile
    And mcp_reader has only these privileges on tables and views:
      | relation           | privileges |
      | ResourceAccess     | SELECT     |
      | my_accounts        | SELECT     |
      | my_concepts        | SELECT     |
      | my_contents        | SELECT     |
      | my_documents       | SELECT     |
      | my_file_references | SELECT     |
      | my_spaces          | SELECT     |
    And mcp_reader has no privilege on sequences
    And mcp_reader passes mcp_guard on a new database connection

  Scenario: The database refuses writes from an MCP session
    Then an MCP session of space s1 is refused insert, update and delete on Concept
    And an MCP session of space s1 is refused insert, update and delete on Content
    And an MCP session of space s1 is refused insert, update and delete on Document
    And an MCP session of space s1 is refused insert, update and delete on ResourceAccess
    And an MCP session of space s1 gets a permission error calling create_secret_token with '{"v_payload": {}}'
    And an MCP session of space s1 gets a permission error calling accept_group_invitation with '{"token": "no such token"}'
    And an MCP session of space s1 gets a permission error calling get_secret_token with '{"token": "no such token"}'
    And an MCP session of space s1 gets a permission error calling upsert_concepts with '{"v_space_id": 1, "data": []}'
    And an MCP session of space s1 gets a permission error calling upsert_content with '{"v_space_id": 1, "data": [], "v_creator_id": 1}'
    And an MCP session of space s1 gets a permission error calling upsert_documents with '{"v_space_id": 1, "data": []}'
    And an MCP session of space s1 gets a permission error calling upsert_content_embedding with '{"content_id": 1, "model": "m", "embedding_array": []}'
    And an MCP session of space s1 gets a permission error calling upsert_accounts_in_space with '{"space_id_": 1, "accounts": []}'
    And the database should contain 5 Concept

  Scenario: The plugin session keeps its write access
    Then a user logged in space s1 can call create_secret_token with '{"v_payload": {}}'
    And a user logged in space s1 should get these write results in space s1:
      | table    | insert  | update  | delete  |
      | Concept  | allowed | allowed | allowed |
      | Content  | allowed | allowed | allowed |
      | Document | allowed | allowed | allowed |
