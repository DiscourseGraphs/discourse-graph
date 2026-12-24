Feature: Node type discovery
  User story:
  * As an agent reading a space's discourse graph
  * I want the node types I can read, identified by rid
  * So that I can filter search by node type

  Acceptance criteria:
  * Every node type readable in my_concepts is listed, including types with no nodes
  * Relation types and node types of spaces I cannot read are not listed
  * A node type that cannot be converted, such as one without an author, is skipped without hiding the others
  * Same-named node types of different spaces are separate entries
  * A listed node type's rid matches the node type rid of a node read by rid

  Background:
    Given the database is blank
    And the user user1 opens the Roam plugin in space s1
    And the user user2 opens the Roam plugin in space s2
    And the user user3 opens the Roam plugin in space s3
    And Concept are added to the database:
      | $id | name     | _space_id | _author_id | source_local_id | created    | last_modified | @is_schema | _schema_id | @literal_content                   | @reference_content |
      | k1  | Claim    | s1        | user1      | lk1             | 2025/01/01 | 2025/01/01    | true       |            | {}                                 | {}                 |
      | k2  | Claim    | s2        | user2      | lk2             | 2025/01/01 | 2025/01/01    | true       |            | {}                                 | {}                 |
      | k3  | Evidence | s1        | user1      | lk3             | 2025/01/01 | 2025/01/01    | true       |            | {}                                 | {}                 |
      | k4  | Question | s3        | user3      | lk4             | 2025/01/01 | 2025/01/01    | true       |            | {}                                 | {}                 |
      | r1  | Supports | s1        | user1      | lr1             | 2025/01/01 | 2025/01/01    | true       |            | {"roles":["source","destination"]} | {}                 |
      | k5  | Orphan   | s1        |            | lk5             | 2025/01/01 | 2025/01/01    | true       |            | {}                                 | {}                 |
    And Concept are added to the database:
      | $id | name    | _space_id | _author_id | source_local_id | created    | last_modified | @is_schema | _schema_id | @literal_content | @reference_content |
      | n1  | claim 1 | s1        | user1      | ln1             | 2025/01/01 | 2025/01/01    | false      | k1         | {}               | {}                 |
      | n3  | claim 3 | s2        | user2      | ln3             | 2025/01/01 | 2025/01/01    | false      | k2         | {}               | {}                 |
    And user of space s1 creates group g1
    And user of space s1 adds space s2 to group g1

  Scenario: Without a grant, a space lists only its own node types
    Then a user logged in space s2 should list these node types:
      | label | space | localId |
      | Claim | s2    | lk2     |

  Scenario: Reader access lists every node type of the space, with or without nodes
    When SpaceAccess are added to the database:
      | _account_uid | _space_id | permissions |
      | g1           | s1        | reader      |
    Then a user logged in space s2 should list these node types:
      | label    | space | localId |
      | Claim    | s1    | lk1     |
      | Evidence | s1    | lk3     |
      | Claim    | s2    | lk2     |

  Scenario: Partial access lists only individually shared node types
    When SpaceAccess are added to the database:
      | _account_uid | _space_id | permissions |
      | g1           | s1        | partial     |
    And ResourceAccess are added to the database:
      | _account_uid | _space_id | source_local_id |
      | g1           | s1        | ln1             |
      | g1           | s1        | lk1             |
    Then a user logged in space s2 should list these node types:
      | label | space | localId |
      | Claim | s1    | lk1     |
      | Claim | s2    | lk2     |

  Scenario: A listed node type's rid matches the node type of a node read by rid
    When the user maparent opens the Roam plugin in space MAPLab
    And user of space MAPLab creates group g2
    And user of space MAPLab adds space s2 to group g2
    And SpaceAccess are added to the database:
      | _account_uid | _space_id | permissions |
      | g2           | MAPLab    | reader      |
    And user maparent publishes the example Roam node to space MAPLab
    Then a user logged in space s2 lists the node type of the example Roam node of space MAPLab
