# Internal retrieval API

Request and response schemas are in `packages/database/src/retrievalApi.ts`.

## `GET /api/internal/v1/node-types`

Lists the node types the caller can read. Pass a type's `rid` to search to filter by that type.

- **Input:** none. Send the session token as `Authorization: Bearer <token>`.
- **Output:** `getNodeTypesOutputSchema`. Each node type has a `rid` and a `name`.
- **Errors:** `unauthenticated` (401) and `dependency_error` (503).

```json
{
  "requestId": "0b9f6c1e-6f0e-4c55-9a53-6f0a3b0f2f0e",
  "data": {
    "nodeTypes": [
      {
        "rid": "https://roamresearch.com/#/app/my-graph/abc123",
        "name": "Claim"
      }
    ]
  }
}
```

- The list includes readable types that have no nodes. It leaves out relation types and types that can't be converted, such as one without an author.
- Types with the same name in different spaces are separate entries. Tell them apart by `rid`.
