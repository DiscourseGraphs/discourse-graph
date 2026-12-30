Feature: Sharing a node by link
  User story:
  * As an editor of a space
  * I want to give someone a link to one node
  * So that they can read it without an account, and nobody else finds it

  Acceptance criteria:
  * Anyone with the key of a link that is on reads that node's title, body and content type, and nothing else
  * A key that is unknown, malformed, or of a link that is off reads nothing
  * Turning a link off and on again keeps its key
  * Only editors of the space can see, turn on, turn off or list its links
  * A link can only be turned on for an instance node whose body is stored
  * Turning on a link does not change what anyone sees in the views or the search functions

  Background:
    Given the database is blank
    And the user user1 opens the Roam plugin in space s1
    And the user user2 opens the Roam plugin in space s2
    And Document are added to the database:
      | $id | _space_id | _author_id | source_local_id | created    | last_modified |
      | d1  | s1        | user1      | ln1             | 2025/01/01 | 2025/01/01    |
      | d2  | s1        | user1      | ln2             | 2025/01/01 | 2025/01/01    |
      | d3  | s1        | user1      | ln3             | 2025/01/01 | 2025/01/01    |
      | d4  | s2        | user2      | ln1             | 2025/01/01 | 2025/01/01    |
    # ln2 has no direct content, and the full content of ln3 is in neither format that counts as a body.
    And Content are added to the database:
      | $id | _document_id | _space_id | _author_id | source_local_id | variant | scale    | content_type           | text                           | created    | last_modified |
      | c1  | d1           | s1        | user1      | ln1             | direct  | document | text/plain             | Title one                      | 2025/01/01 | 2025/01/01    |
      | c1f | d1           | s1        | user1      | ln1             | full    | document | text/roam+markdown     | Body one                       | 2025/01/01 | 2025/01/01    |
      | c2f | d2           | s1        | user1      | ln2             | full    | document | text/obsidian+markdown | ---\nstatus: draft\n---\nBody two | 2025/01/01 | 2025/01/01    |
      | c3  | d3           | s1        | user1      | ln3             | direct  | document | text/plain             | Title three                    | 2025/01/01 | 2025/01/01    |
      | c3f | d3           | s1        | user1      | ln3             | full    | document | text/plain             | Plain three                    | 2025/01/01 | 2025/01/01    |
      | ckf | d1           | s1        | user1      | lk1             | full    | document | text/roam+markdown     | Body of a schema               | 2025/01/01 | 2025/01/01    |
      | crf | d1           | s1        | user1      | lr1             | full    | document | text/roam+markdown     | Body of a relation             | 2025/01/01 | 2025/01/01    |
      | c4f | d4           | s2        | user2      | ln1             | full    | document | text/roam+markdown     | Body one of s2                 | 2025/01/01 | 2025/01/01    |
    And Concept are added to the database:
      | $id | name     | _space_id | _author_id | source_local_id | created    | last_modified | @is_schema | @literal_content                   |
      | k1  | Claim    | s1        | user1      | lk1             | 2025/01/01 | 2025/01/01    | true       | {}                                 |
      | kr  | Supports | s1        | user1      | lkr             | 2025/01/01 | 2025/01/01    | true       | {"roles":["source","destination"]} |
      | k2  | Claim    | s2        | user2      | lk1             | 2025/01/01 | 2025/01/01    | true       | {}                                 |
    And Concept are added to the database:
      | $id | name             | _space_id | _author_id | source_local_id | created    | last_modified | @is_schema | _schema_id |
      | n1  | claim 1          | s1        | user1      | ln1             | 2025/01/01 | 2025/01/01    | false      | k1         |
      | n2  | claim 2          | s1        | user1      | ln2             | 2025/01/01 | 2025/01/01    | false      | k1         |
      | n3  | claim 3          | s1        | user1      | ln3             | 2025/01/01 | 2025/01/01    | false      | k1         |
      | r1  | claim 1 supports | s1        | user1      | lr1             | 2025/01/01 | 2025/01/01    | false      | kr         |
      | n4  | claim 1 of s2    | s2        | user2      | ln1             | 2025/01/01 | 2025/01/01    | false      | k2         |

  Scenario: A link opens its own node, in either format
    When a user logged in space s1 turns on the link of node ln1 in space s1
    And a user logged in space s1 turns on the link of node ln2 in space s1
    And a user logged in space s2 turns on the link of node ln1 in space s2
    Then the link of node ln1 in space s1 should read:
      | title     | body     | content_type       |
      | Title one | Body one | text/roam+markdown |
    And the link of node ln2 in space s1 should read:
      | title   | body                           | content_type           |
      | claim 2 | ---\nstatus: draft\n---\nBody two | text/obsidian+markdown |
    And the link of node ln1 in space s2 should read:
      | title         | body           | content_type       |
      | claim 1 of s2 | Body one of s2 | text/roam+markdown |

  Scenario: A link shows the original body, even when it is empty
    Given Content are added to the database:
      | $id | _document_id | _space_id | _author_id | source_local_id | variant | scale    | content_type           | @original | text      | created    | last_modified |
      | c1o | d1           | s1        | user1      | ln1             | full    | document | text/obsidian+markdown | null      | Converted | 2025/01/01 | 2025/01/01    |
      | c2r | d2           | s1        | user1      | ln2             | full    | document | text/roam+markdown     | null      | Converted | 2025/01/01 | 2025/01/01    |
    When a user logged in space s1 turns on the link of node ln1 in space s1
    And a user logged in space s1 turns on the link of node ln2 in space s1
    Then the link of node ln1 in space s1 should read:
      | title     | body     | content_type       |
      | Title one | Body one | text/roam+markdown |
    And the link of node ln2 in space s1 should read:
      | title   | body                           | content_type           |
      | claim 2 | ---\nstatus: draft\n---\nBody two | text/obsidian+markdown |
    When the body of node ln1 in space s1 is emptied
    Then the link of node ln1 in space s1 should read:
      | title     | body | content_type       |
      | Title one |      | text/roam+markdown |

  Scenario Outline: A key that opens no link reads nothing
    When a user logged in space s1 turns on the link of node ln1 in space s1
    Then the link key "<key>" should read nothing

    Examples:
      | key                                  |
      | 00000000-0000-0000-0000-000000000000 |
      | not-a-key                            |
      | 00000000-0000-0000-0000-00000000000  |
      | ' OR true --                         |
      |                                      |

  Scenario: Turning a link off blocks it, and turning it on again restores the same key
    Then the link of node ln1 in space s1 should be absent
    # Turning off a link that does not exist leaves no trace.
    When a user logged in space s1 turns off the link of node ln1 in space s1
    Then the link of node ln1 in space s1 should be absent
    When a user logged in space s1 turns on the link of node ln1 in space s1
    Then the link of node ln1 in space s1 should be on
    When a user logged in space s1 turns off the link of node ln1 in space s1
    Then the link of node ln1 in space s1 should be off
    And the link of node ln1 in space s1 should read nothing
    # This step and "should be on" fail if the key has changed.
    When a user logged in space s1 turns on the link of node ln1 in space s1
    Then the link of node ln1 in space s1 should be on
    And the link of node ln1 in space s1 should read:
      | title     | body     | content_type       |
      | Title one | Body one | text/roam+markdown |

  Scenario Outline: A link can only be turned on for an instance node with a stored body
    Then a user logged in space s1 fails to turn on the link of node <node> in space s1 because "<reason>"
    And the link of node <node> in space s1 should be absent

    Examples:
      | node    | reason                         |
      | missing | it is not stored in this space |
      | lk1     | it is a schema or a relation   |
      | lr1     | it is a schema or a relation   |
      | ln3     | its body is not stored         |

  Scenario Outline: A link that is on reads nothing once its node <change>
    Given a user logged in space s1 turns on the link of node ln1 in space s1
    When node ln1 in space s1 <change>
    Then the link of node ln1 in space s1 should read nothing
    And a user logged in space s1 fails to turn on the link of node ln1 in space s1 because "<reason>"
    And the link of node ln1 in space s1 should be on
    And a user logged in space s1 should list these link-shared nodes of space s1:
      | node |
      | ln1  |
    When a user logged in space s1 turns off the link of node ln1 in space s1
    Then the link of node ln1 in space s1 should be off

    Examples:
      | change             | reason                         |
      | goes missing       | it is not stored in this space |
      | loses its body     | its body is not stored         |
      | becomes a schema   | it is a schema or a relation   |
      | becomes a relation | it is a schema or a relation   |

  Scenario: A link works again when sync recreates its node
    Given a user logged in space s1 turns on the link of node ln1 in space s1
    And node ln1 in space s1 goes missing
    When Content are added to the database:
      | $id | _document_id | _space_id | _author_id | source_local_id | variant | scale    | content_type       | text         | created    | last_modified |
      | c5f | d1           | s1        | user1      | ln1             | full    | document | text/roam+markdown | New body one | 2025/01/01 | 2025/01/02    |
    And Concept are added to the database:
      | $id | name        | _space_id | _author_id | source_local_id | created    | last_modified | @is_schema | _schema_id |
      | n5  | new claim 1 | s1        | user1      | ln1             | 2025/01/01 | 2025/01/02    | false      | k1         |
    Then the link of node ln1 in space s1 should read:
      | title       | body         | content_type       |
      | new claim 1 | New body one | text/roam+markdown |

  Scenario: Only links that are on are listed, for their own space
    Then a user logged in space s1 should list these link-shared nodes of space s1:
      | node |
    When a user logged in space s1 turns on the link of node ln1 in space s1
    And a user logged in space s1 turns on the link of node ln2 in space s1
    And a user logged in space s2 turns on the link of node ln1 in space s2
    And a user logged in space s1 turns off the link of node ln1 in space s1
    Then a user logged in space s1 should list these link-shared nodes of space s1:
      | node |
      | ln2  |

  Scenario: The list is complete past the API's row limit
    Given space s1 has 1001 links that are on, to nodes that are missing
    Then a user logged in space s1 should list 1001 link-shared nodes of space s1

  Scenario: Editors through a group can manage links
    Given the user user3 opens the Roam plugin in space s3
    And user of space s1 creates group editors
    And user of space s1 adds space s3 to group editors
    And SpaceAccess are added to the database:
      | _account_uid | _space_id | permissions |
      | editors      | s1        | editor      |
    When a user logged in space s1 turns on the link of node ln1 in space s1
    And a user logged in space s3 turns off the link of node ln1 in space s1
    Then the link of node ln1 in space s1 should be off
    # Fails if the key has changed.
    When a user logged in space s3 turns on the link of node ln1 in space s1
    Then a user logged in space s3 should list these link-shared nodes of space s1:
      | node |
      | ln1  |

  Scenario: Two editors turning on the same link at once get the same key
    Given the user user3 opens the Roam plugin in space s3
    And user of space s1 creates group editors
    And user of space s1 adds space s3 to group editors
    And SpaceAccess are added to the database:
      | _account_uid | _space_id | permissions |
      | editors      | s1        | editor      |
    Then users logged in spaces s1 and s3 get the same key turning on the link of node ln1 in space s1 at once

  Scenario: Only editors can manage links
    Given the user user3 opens the Roam plugin in space s3
    And user of space s1 creates group readers
    And user of space s1 adds space s3 to group readers
    And SpaceAccess are added to the database:
      | _account_uid | _space_id | permissions |
      | readers      | s1        | reader      |
    When a user logged in space s1 turns on the link of node ln1 in space s1
    Then a user logged in space s2 is refused managing the link of node ln1 in space s1
    And a user logged in space s3 is refused managing the link of node ln1 in space s1
    And an anonymous client cannot call the functions managing the link of node ln1 in space s1
    And an MCP session of space s1 cannot call the functions managing the link of node ln1 in space s1
    And the link of node ln1 in space s1 should be on

  Scenario: Clients reach the share table only through the functions
    Then the API should not expose the link share table
    And no client role has a privilege on schema dg_private or anything in it
    And only these client roles can execute the link functions:
      | function                  | role          |
      | get_node_link             | authenticated |
      | list_link_shared_node_ids | authenticated |
      | read_node_link            | anon          |
      | set_node_link_enabled     | authenticated |

  Scenario: Turning on a link does not make its node easier to find
    # ln4 is public, so an empty result cannot pass for an unchanged one.
    Given Document are added to the database:
      | $id | _space_id | _author_id | source_local_id | created    | last_modified |
      | d5  | s1        | user1      | ln4             | 2025/01/01 | 2025/01/01    |
    And Content are added to the database:
      | $id | _document_id | _space_id | _author_id | source_local_id | variant | scale    | content_type       | text      | created    | last_modified |
      | c5f | d5           | s1        | user1      | ln4             | full    | document | text/roam+markdown | Body four | 2025/01/01 | 2025/01/01    |
    And Concept are added to the database:
      | $id | name    | _space_id | _author_id | source_local_id | created    | last_modified | @is_schema | _schema_id |
      | n5  | claim 4 | s1        | user1      | ln4             | 2025/01/01 | 2025/01/01    | false      | k1         |
    And these contents have embeddings:
      | content | obsolete |
      | c2f     | false    |
      | c5f     | false    |
    And SpaceAccess are added to the database:
      | _account_uid | _space_id | permissions |
      | everyone     | s1        | partial     |
    And ResourceAccess are added to the database:
      | _account_uid | _space_id | source_local_id |
      | everyone     | s1        | ln4             |
    Then turning on the link of node ln2 in space s1 changes nothing that an anonymous client or space s2 finds in the main views and search, which include node ln4

  Scenario: Deleting a space deletes its links
    Given a user logged in space s1 turns on the link of node ln1 in space s1
    And a user logged in space s2 turns on the link of node ln1 in space s2
    When space s1 is deleted
    Then the link of node ln1 in space s1 should read nothing
    And the link share table should hold 0 links of space s1
    And the link share table should hold 1 links of space s2
