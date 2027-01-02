Feature: Readable node by rid
  User story:
  * As an agent reading a space's discourse graph
  * I want one node by its rid, with its body and where it came from
  * So that I can quote the node and cite its type, author and source

  Acceptance criteria:
  * A readable node is returned as a CrossApp node with its full body if stored, type, author, space and source link or
  path
  * A node the reader can't read gives the same not_found as a node that doesn't exist
  * A node without a body is returned without one, and a stored empty body is returned

  Background:
    Given the database is blank
    And the user maparent opens the Roam plugin in space MAPLab
    And the user user2 opens the Roam plugin in space s2
    And the user user3 opens the Roam plugin in space s3
    And user of space MAPLab creates group g1
    And user of space MAPLab adds space s2 to group g1
    And SpaceAccess are added to the database:
      | _account_uid | _space_id | permissions |
      | g1           | MAPLab    | reader      |

  Scenario: A readable Roam node comes with its body, type, author and source link
    When user maparent publishes the example Roam node to space MAPLab
    Then a user logged in space s2 reads the example Roam node of space MAPLab by rid with its body and provenance

  Scenario: An unreadable node gives the same not_found as a missing one
    When user maparent publishes the example Roam node to space MAPLab
    Then a user logged in space s3 reading the example Roam node of space MAPLab gets the same result as reading a missing node

  Scenario: A node without a body is returned without one
    When user maparent publishes the example Roam node without its body to space MAPLab
    Then a user logged in space s2 reading the example Roam node of space MAPLab gets the node without a body

  Scenario: A stored empty body is returned
    When user maparent publishes the example Roam node with an empty body to space MAPLab
    Then a user logged in space s2 reading the example Roam node of space MAPLab gets an empty body

  Scenario: The original body is returned when a translation is stored too
    When user maparent publishes the example Roam node to space MAPLab
    And space MAPLab also stores a translated body of the example Roam node
    Then a user logged in space s2 reads the example Roam node of space MAPLab by rid with its body and provenance

  Scenario: A translated body doesn't stand in for a missing original
    When user maparent publishes the example Roam node without its body to space MAPLab
    And space MAPLab also stores a translated body of the example Roam node
    Then a user logged in space s2 reading the example Roam node of space MAPLab gets the node without a body

  Scenario: A body in an unsupported content type is content_unavailable
    When user maparent publishes the example Roam node to space MAPLab
    And the body of the example Roam node in space MAPLab has an unsupported content type
    Then a user logged in space s2 reading the example Roam node of space MAPLab gets content_unavailable

  Scenario: A node shared without its type is content_unavailable
    When user maparent publishes the example Roam node to space MAPLab
    And the user user4 opens the Roam plugin in space s4
    And user of space MAPLab creates group g2
    And user of space MAPLab adds space s4 to group g2
    And SpaceAccess are added to the database:
      | _account_uid | _space_id | permissions |
      | g2           | MAPLab    | partial     |
    And ResourceAccess are added to the database:
      | _account_uid | _space_id | source_local_id |
      | g2           | MAPLab    | tgWb6JozF       |
    Then a user logged in space s4 reading the example Roam node of space MAPLab gets content_unavailable
    When ResourceAccess are added to the database:
      | _account_uid | _space_id | source_local_id |
      | g2           | MAPLab    | rCLM0schema     |
    Then a user logged in space s4 reads the example Roam node of space MAPLab by rid with its body and provenance

  Scenario: A readable Obsidian node comes with its source path
    Given the user obs1 opens the Obsidian plugin in space ObsLab
    And SpaceAccess are added to the database:
      | _account_uid | _space_id | permissions |
      | g1           | ObsLab    | reader      |
    And Document are added to the database:
      | $id | _space_id | _author_id | source_local_id | created    | last_modified |
      | d1  | ObsLab    | obs1       | on1             | 2025/01/01 | 2025/01/01    |
    And Content are added to the database:
      | $id | _document_id | _space_id | _author_id | source_local_id | variant | scale    | text               | created    | last_modified | @metadata                       | content_type           |
      | c1  | d1           | ObsLab    | obs1       | on1             | direct  | document | EVD - REM sleep    | 2025/01/01 | 2025/01/01    | {"filePath": "Evidence/REM.md"} | text/plain             |
      | c1f | d1           | ObsLab    | obs1       | on1             | full    | document | REM sleep and more | 2025/01/01 | 2025/01/01    | {}                              | text/obsidian+markdown |
    And Concept are added to the database:
      | $id | name     | _space_id | _author_id | source_local_id | created    | last_modified | @is_schema | _schema_id | @literal_content | @reference_content |
      | k1  | Evidence | ObsLab    | obs1       | evd             | 2025/01/01 | 2025/01/01    | true       |            | {}               | {}                 |
    And Concept are added to the database:
      | $id | name | _space_id | _author_id | source_local_id | created    | last_modified | @is_schema | _schema_id | @literal_content            | @reference_content |
      | n1  | REM  | ObsLab    | obs1       | on1             | 2025/01/01 | 2025/01/01    | false      | k1         | {"core_title": "REM sleep"} | {}                 |
    Then a user logged in space s2 reads this node:
      | space  | node | title           | body               | contentType            | typeId | type     | author | sourcePath      |
      | ObsLab | on1  | EVD - REM sleep | REM sleep and more | text/obsidian+markdown | evd    | Evidence | obs1   | Evidence/REM.md |

  Scenario: The node matches the shared node read, with slots in its own and another space
    Given Document are added to the database:
      | $id | _space_id | _author_id | source_local_id | created    | last_modified |
      | d2  | s3        | user3      | r1              | 2025/01/01 | 2025/01/01    |
    And Content are added to the database:
      | $id | _document_id | _space_id | _author_id | source_local_id | variant | scale    | text         | created    | last_modified |
      | c2  | d2           | s3        | user3      | r1              | direct  | document | [[RES]] - r1 | 2025/01/01 | 2025/01/02    |
      | c2f | d2           | s3        | user3      | r1              | full    | document | the result   | 2025/01/01 | 2025/01/03    |
    And Concept are added to the database:
      | $id | name   | _space_id | _author_id | source_local_id | created    | last_modified | @is_schema | _schema_id | @literal_content                  | @reference_content |
      | t1  | Result | s3        | user3      | res             | 2025/01/01 | 2025/01/01    | true       |            | {"format": "[[RES]] - {content}"} | {}                 |
      | t2  | Claim  | MAPLab    | maparent   | clm             | 2025/01/01 | 2025/01/01    | true       |            | {}                                | {}                 |
    And Concept are added to the database:
      | $id | name  | _space_id | _author_id | source_local_id | created    | last_modified | @is_schema | _schema_id | @literal_content | @reference_content |
      | n2  | near  | s3        | user3      | near            | 2025/01/01 | 2025/01/01    | false      | t1         | {}               | {}                 |
      | n3  | other | MAPLab    | maparent   | other           | 2025/01/01 | 2025/01/01    | false      | t2         | {}               | {}                 |
    And Concept are added to the database:
      | $id | name | _space_id | _author_id | source_local_id | created    | last_modified | @is_schema | _schema_id | @literal_content | @_reference_content         |
      | n4  | r1   | s3        | user3      | r1              | 2025/01/01 | 2025/01/01    | false      | t1         | {}               | {"near": "n2", "far": "n3"} |
    And SpaceAccess are added to the database:
      | _account_uid | _space_id | permissions |
      | g1           | s3        | reader      |
    Then a user logged in space s2 gets the same node r1 of space s3 from the shared node read
