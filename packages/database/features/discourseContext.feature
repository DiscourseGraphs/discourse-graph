Feature: One-hop discourse context
  User story:
  * As an agent reading the graph through a space login
  * I want the discourse relations that touch one node
  * In order to use the node's context, not only the node

  Acceptance criteria:
  * Relations where the node is the source and where it is the destination are both returned
  * A relation with an unreadable endpoint or type is left out, and the call does not fail
  * An unreadable or unknown node RID gives an empty context, and the call does not fail
  * A self-link appears once as source and once as destination
  * Two relations with the same type stay distinct
  * Concepts that refer to the node without being source/destination relations are left out

  Background:
    Given the database is blank
    And the user user1 opens the Roam plugin in space s1
    And the user user2 opens the Roam plugin in space s2
    And Concept are added to the database:
      | $id | name     | _space_id | _author_id | source_local_id | created    | last_modified | @is_schema | _schema_id | @literal_content                     | @reference_content |
      | k1  | Claim    | s1        | user1      | lk1             | 2025/01/01 | 2025/01/01    | true       |            | {}                                   | {}                 |
      | kr  | Supports | s1        | user1      | lkr             | 2025/01/01 | 2025/01/01    | true       |            | {"roles": ["source", "destination"]} | {}                 |
      | kq  | Informs  | s1        | user1      | lkq             | 2025/01/01 | 2025/01/01    | true       |            | {"roles": ["source", "destination"]} | {}                 |
      | ko  | Opposes  | s1        | user1      | lko             | 2025/01/01 | 2025/01/01    | true       |            | {"roles": ["target", "source"]}      | {}                 |
      | k2r | Supports | s2        | user2      | lk2r            | 2025/01/01 | 2025/01/01    | true       |            | {"roles": ["source", "destination"]} | {}                 |
    And Concept are added to the database:
      | $id | name    | _space_id | _author_id | source_local_id | created    | last_modified | @is_schema | _schema_id | @literal_content | @reference_content |
      | n1  | claim 1 | s1        | user1      | ln1             | 2025/01/01 | 2025/01/01    | false      | k1         | {}               | {}                 |
      | n2  | claim 2 | s1        | user1      | ln2             | 2025/01/01 | 2025/01/01    | false      | k1         | {}               | {}                 |
      | n3  | claim 3 | s1        | user1      | ln3             | 2025/01/01 | 2025/01/01    | false      | k1         | {}               | {}                 |
      | m1  | claim 4 | s2        | user2      | lm1             | 2025/01/01 | 2025/01/01    | false      | k1         | {}               | {}                 |
    And Concept are added to the database:
      | $id | name       | _space_id | _author_id | source_local_id | created    | last_modified | @is_schema | _schema_id | @literal_content | @_reference_content                   |
      | r1  | supports 1 | s1        | user1      | lr1             | 2025/01/01 | 2025/01/01    | false      | kr         | {}               | {"source": "n1", "destination": "n2"} |
      | r2  | supports 2 | s1        | user1      | lr2             | 2025/01/01 | 2025/01/01    | false      | kr         | {}               | {"source": "n3", "destination": "n1"} |
      | r3  | supports 3 | s1        | user1      | lr3             | 2025/01/01 | 2025/01/01    | false      | kr         | {}               | {"source": "n1", "destination": "n1"} |
      | r4  | supports 4 | s1        | user1      | lr4             | 2025/01/01 | 2025/01/01    | false      | kr         | {}               | {"source": "n1", "destination": "n2"} |
      | r5  | informs 1  | s1        | user1      | lr5             | 2025/01/01 | 2025/01/01    | false      | kq         | {}               | {"source": "n1", "destination": "n3"} |
      | x1  | opposes 1  | s1        | user1      | lx1             | 2025/01/01 | 2025/01/01    | false      | ko         | {}               | {"target": "n1", "source": "n2"}      |
      | x2  | claim 5    | s1        | user1      | lx2             | 2025/01/01 | 2025/01/01    | false      | k1         | {}               | {"sourceDocument": "n1"}              |
      | r6  | supports 6 | s2        | user2      | lr6             | 2025/01/01 | 2025/01/01    | false      | kr         | {}               | {"source": "m1", "destination": "n1"} |
      | r7  | supports 7 | s2        | user2      | lr7             | 2025/01/01 | 2025/01/01    | false      | k2r        | {}               | {"source": "m1", "destination": "n1"} |
    And user of space s1 creates group g1
    And user of space s1 adds space s2 to group g1

  Scenario: Source, destination, self-link and same-type relations, without non-relation references
    When a user logged in space s1 calls getDiscourseContext for node ln1 of space s1
    Then the discourse context should be:
      | relation | name       | isSource | node | space |
      | lr1      | supports 1 | true     | ln2  | s1    |
      | lr2      | supports 2 | false    | ln3  | s1    |
      | lr3      | supports 3 | true     | ln1  | s1    |
      | lr3      | supports 3 | false    | ln1  | s1    |
      | lr4      | supports 4 | true     | ln2  | s1    |
      | lr5      | informs 1  | true     | ln3  | s1    |

  Scenario: Relations with an unreadable endpoint or type are left out without failing
    When SpaceAccess are added to the database:
      | _account_uid | _space_id | permissions |
      | g1           | s1        | partial     |
    And ResourceAccess are added to the database:
      | _account_uid | _space_id | source_local_id |
      | g1           | s1        | lk1             |
      | g1           | s1        | lkr             |
      | g1           | s1        | ln1             |
      | g1           | s1        | ln3             |
      | g1           | s1        | lr1             |
      | g1           | s1        | lr2             |
      | g1           | s1        | lr3             |
      | g1           | s1        | lr5             |
    And a user logged in space s2 calls getDiscourseContext for node ln1 of space s1
    Then the discourse context should be:
      | relation | name       | isSource | node | space |
      | lr2      | supports 2 | false    | ln3  | s1    |
      | lr3      | supports 3 | true     | ln1  | s1    |
      | lr3      | supports 3 | false    | ln1  | s1    |
      | lr7      | supports 7 | false    | lm1  | s2    |

  Scenario: An unreadable or unknown node RID gives an empty context without failing
    When a user logged in space s2 calls getDiscourseContext for node ln1 of space s1
    Then the discourse context should be empty
    When a user logged in space s1 calls getDiscourseContext for node lmissing of space s1
    Then the discourse context should be empty

  Scenario: A relation whose type lives in another space is left out without failing
    When SpaceAccess are added to the database:
      | _account_uid | _space_id | permissions |
      | g1           | s1        | reader      |
    And a user logged in space s2 calls getDiscourseContext for node lm1 of space s2
    Then the discourse context should be:
      | relation | name       | isSource | node | space |
      | lr7      | supports 7 | true     | ln1  | s1    |
