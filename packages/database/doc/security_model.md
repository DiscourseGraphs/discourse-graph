# Database access control

This note explains how the database decides who can read and write what, why some of its choices look risky to Supabase's security advisor, and the rules a change must follow to keep access correct. Read it before adding a table, a policy, a view or a `SECURITY DEFINER` function. Update it when one of those rules changes.

## Roles

Supabase sends every API request as one of four Postgres roles:

- `anon`: a request made with the public API key and no login.
- `authenticated`: a logged-in request. The plugins log in as their space's "anonymous" account (`agent_type = 'anonymous'`), so they use `authenticated`, not `anon`.
- `service_role`: the server key. It bypasses row-level security. Edge functions such as `create-space` use it; clients never get it.
- `mcp_reader`: a session that a plugin handed over to an MCP. It is logged in as the space account, so it reads what that account reads, but it can't write (see [The `mcp_reader` role](#the-mcp_reader-role)).

`anon` reads only what is public: resources granted to the everyone pseudo-user (see [Public access](#public-access)). It can also open a single node with the key of its share link (see [Sharing a node by link](#sharing-a-node-by-link)).

## How access is enforced

Every table has row-level security (RLS) policies. Postgres checks them for each row a query touches.

The policies call helper functions such as `my_space_ids(access_level)` and `account_ids_in_shared_spaces(access_level)`. Most helpers are `SECURITY DEFINER` with `SET search_path = ''`: they run with the owner's rights, so they can read `SpaceAccess` and `group_membership` without being filtered by those tables' policies, and a policy calling them doesn't recurse into other policies.

The `SET` clause stops Postgres from inlining a helper, so a helper that takes a row column runs its own query for every row. Policies avoid this by calling helpers that take no row column, wrapped in `(SELECT ...)`, for example `space_id = any((SELECT my_space_ids('reader'))::bigint [])`. Postgres evaluates that form, an InitPlan, once per query (ENG-2443, ENG-2446). The policies on the contributor tables' writes, `group_membership` and `sync_info` still call a helper per row.

`my_user_accounts()` is the base of most helpers. It returns the current user's id, the ids of the groups they belong to, and the everyone pseudo-user. A space or resource is accessible when a `SpaceAccess` or `ResourceAccess` row grants it to one of those ids. It is declared `ROWS 10`, because Postgres can't inline it and its default estimate of 1000 rows makes the planner scan `SpaceAccess`. The hint changes only the plan, not who sees what.

### Public access

The everyone pseudo-user has the uid `everyone_uid()`, the nil UUID. A grant to it applies to every caller, logged in or not (ENG-1837). It is a row in `auth.users` with no email, so nobody can log in as it, and only group admins add group members, so it never becomes a group.

- A single node is public with `SpaceAccess(everyone, 'partial')` plus a `ResourceAccess` row for the node.
- A whole space is public with `SpaceAccess(everyone, 'reader')`.
- The check constraint `SpaceAccess_everyone_read_only` keeps it at `reader` or below, because every caller gets its permissions.

Two helpers list the caller's uids, and a policy must pick the right one:

- `my_user_accounts()` includes the everyone pseudo-user. Use it to decide what the caller can read.
- `my_identity_accounts()` leaves it out. Use it wherever a public grant must not count as the caller's own. Today that covers the `ResourceAccess` delete policy, sharing a space (`account_ids_in_shared_spaces`, `accounts_in_my_partial_spaces`), the real names in `my_accounts`, and `AgentIdentifier` reads, which hold emails.

An account that the caller reaches only through a public grant shows in `my_accounts` as `anonymous #<id>`.

Known gap: the `SpaceAccess` and `LocalAccess` select policies still use `my_space_ids('reader')`, so in a space published at `reader` level every logged-in user can list who has access. Issue candidate: [Readers of a space can list who else has access to it](https://roamresearch.com/#/app/discourse-graphs/page/jzinnZmMa). Such a space also shows its `ResourceAccess` rows to everyone, on purpose: it needs no other grants.

### Sharing a node by link

An editor of a space can turn on a link to one node. Whoever has the link can read that node without logging in, and turning the link on helps nobody else find the node (ENG-2608). This is not public access: it adds no `SpaceAccess` or `ResourceAccess` row, so the policies, the `my_*` views and search don't know about it.

The links are in `dg_private.node_link_share`, one row per node, with a random key and an on/off flag. `dg_private` is for tables that clients must not reach:

- It is not in `[api] schemas` in `config.toml`, so PostgREST doesn't serve it. Keep it out.
- `base.sql` gives client roles default privileges in `public` only, and revokes `PUBLIC` from new functions in every schema. So client roles, `service_role` included, get nothing on what is created here. Grant them nothing, not even `USAGE` on the schema.
- Its tables enable RLS and have no policy, so a grant made by mistake still shows no rows, except to `service_role`.

Clients go through four `SECURITY DEFINER` functions:

- `get_node_link`, `set_node_link_enabled` and `list_link_shared_node_ids` are for `authenticated`, and require editor access to the space. The list leaves out the keys.
- `read_node_link` is for `anon`. It returns the title, body and content type of the node that a key opens. The body is as stored, so whoever has the key can read an Obsidian note's properties, even though the web page hides them.

Rules that a change to them must keep:

- The key is the only thing that protects the node. Keep it out of logs and error messages, and show it only to editors.
- `read_node_link` returns the same `null` whether the key is malformed, unknown or turned off, or its node can't be shown.
- Only instance nodes can be shared. `read_node_link` checks this again, because a node can become a schema or a relation after its link was turned on.
- Turning a link off keeps its row and key, and so does deleting the node, so the same link works again later. Only deleting the space deletes the row.

`features/nodeLinkShare.feature` checks all but the first rule, and that no client role has a privilege in `dg_private`.

### Policies that read `LocalAccess`

The `PlatformAccount` write policies read `LocalAccess` directly, through its primary key, so checking one account stays cheap. They read it as the caller, so its own select policy filters what they see: narrowing `local_access_select_policy` narrows them too, with no error.

That filter starts at `reader`, but `PlatformAccount` rows are visible from `partial`. So the `PlatformAccount` select policy reads the definer view `accounts_in_my_partial_spaces` instead. Unlike a function, Postgres can inline a view, so one account is checked per row through the primary key, and a full read builds its set once. Three things about this view must stay:

- `DISTINCT`, and no `space_id` column. One row per membership would reveal memberships that `LocalAccess` hides below `reader`.
- `security_barrier`. Without it, a caller's filter that isn't `LEAKPROOF` can run below the access join and see accounts from other spaces.
- Its grants: `SELECT` only. `anon` holds it too (see [Grants made for public access](#grants-made-for-public-access)). It returns no rows to `anon`, because it counts only the caller's own grants.

### Account and group writes

- `authenticated` can't insert into `PlatformAccount`, and has `UPDATE` on it per column, so clients can't set who owns an account (`dg_account`) or change what identifies it (`agent_type`, `platform`, `account_local_id`). A new column isn't client-writable until it's added to the grant. Clients create and upsert accounts through `upsert_account_in_space`, which also adds the account to the space (ENG-2447).
- `upsert_account_in_space` requires editor access to the space, and grants no `SpaceAccess` (ENG-2439). `LocalAccess` says an account belongs to a space and grants nothing.
- `LocalAccess` writes require editor access to the row's own space (ENG-2447).
- Only a group's admins can add members. The `create-group` edge function adds the first admin with the service role, and `accept_group_invitation` adds invited members (ENG-2438).

### Account reads

- `authenticated` has `SELECT` on `PlatformAccount` per column, without `dg_account` and `metadata`, and `my_accounts` leaves out both columns too (ENG-2441). `dg_account` would show which accounts belong to one person, and nothing uses `metadata` yet.
- A column grant applies to every row, so clients can't read their own `dg_account` from the table either. They get their own user id from their session, and their own accounts from `my_platform_account_ids`.
- Clients must name the columns they read from `PlatformAccount`. `select("*")`, and any filter on a hidden column, fails with a permission error.
- `my_pseudo_accounts` returns `dg_account`, so it has to stay a definer view. Any `anon` grant on `PlatformAccount` has to use the same column list.

### The `my_*` views

The `my_*` views (`my_spaces`, `my_accounts`, `my_concepts`, `my_contents`, `my_documents`, `my_file_references`, `my_contents_with_embedding_openai_text_embedding_3_small_1536`, `my_pseudo_accounts`, `my_groups`) are the main way clients read data.

They are not `security_invoker`: they run as their owner, bypass RLS, and apply their own access filter. This was done for speed, when policies called their helpers once per row and large reads timed out (ENG-1433, ENG-1435). The views compute the user's accessible spaces once per query, in the InitPlan form above (ENG-2344, ENG-2359).

The policies now use that form too, but most views stay definer, because they're still faster. Under RLS, a filter that isn't `LEAKPROOF` has to run after the policy, so it can't use an index. `concept_in_relations` filters with `@>`, and took about 250 times as long through RLS with 273 `ResourceAccess` rows. Reading the tables directly has the same cost. So by default, clients read through these views and write to the tables. The timings are on ENG-2444, which is parked.

Consequences:

- Each view's filter is a second copy of the table's access rules. A change to a policy must be repeated in the views that read the table. We accept this cost, and the security advisor keeps reporting these views.
- Single-table views are automatically updatable, and writes through them would also bypass RLS. Clients only read views, so write privileges are revoked from client roles on every view (ENG-2368, ENG-2359, ENG-2466). The default privileges give them back to `authenticated` on a new view, so it needs the same `REVOKE`.
- Clients depend on the view names and columns, including older plugin versions that are still installed, PostgREST's foreign-key inference and the generated types. Keep them stable.
- They have no `security_barrier`, so a caller's filter that isn't `LEAKPROOF` can run below the access filter and see rows the view would hide (measured on `my_accounts`). PostgREST's fixed filter operators shouldn't allow such a filter, so this matters for direct SQL access. The same reordering is what lets `@>` use its index, so time the relation queries before adding `security_barrier` to `my_concepts`.

## Grants and default privileges

`base.sql` sets the default privileges of every object that `postgres` creates in `public`:

| Role            | Tables and views                       | Sequences         | Functions |
| --------------- | -------------------------------------- | ----------------- | --------- |
| `anon`          | nothing                                | nothing           | nothing   |
| `authenticated` | `SELECT`, `INSERT`, `UPDATE`, `DELETE` | `USAGE`, `SELECT` | `EXECUTE` |
| `service_role`  | everything                             | everything        | `EXECUTE` |

We set these ourselves because the Supabase image's defaults change between versions. Image 17.11.0.018 gives client roles only `TRUNCATE`, `REFERENCES`, `TRIGGER` and `MAINTAIN` on new tables, and nothing on new sequences or functions, so a database built on it from migrations that relied on the image was unusable (ENG-2466).

Because `authenticated` can read and write a new table or view from the start:

- A new table must enable RLS. Without it, every signed-in user can read and write every row, in every space.
- A new view must run as the caller (`security_invoker`), or filter by the caller as the `my_*` views do. A definer view without such a filter shows every row to every signed-in user.

`base.sql` also revokes `PUBLIC` from the global function defaults of the `postgres` role. Postgres grants EXECUTE on every new function to `PUBLIC`, and `anon` inherits it. A schema-level default cannot remove a global one, so this also applies to functions that `postgres` creates in other schemas.

The schema files declare only the exceptions to these defaults, next to the object, with a `--` comment saying which client or policy needs them: every `anon` grant, and every privilege removed from `authenticated` or `service_role`. Functions that are not `SECURITY DEFINER` and don't write run as the caller under RLS, so they are granted to `anon` as a group, at the end of their schema file. Don't write `GRANT ALL ... TO authenticated`: on a table, it includes `TRUNCATE`, which RLS doesn't limit.

`CREATE OR REPLACE FUNCTION` keeps a function's grants, but `DROP FUNCTION` followed by `CREATE FUNCTION` loses them. A migration that recreates a function must repeat its exceptions, such as an `anon` grant. Dropping a view also drops the functions that return its row type, such as `author_of_concept` and `author_of_content` for `my_accounts`, so they need their grants repeated too. `REVOKE ALL ON TABLE` also removes the table's column grants, such as those on `PlatformAccount`.

### Rules

1. A function or view used by a policy must be usable by every role that queries that table: EXECUTE on the function, SELECT on the view. Without it, the query fails with a permission error; it does not return zero rows.
2. Functions called in a view are checked against the role querying the view, not the view owner. A function that is not `SECURITY DEFINER` also runs its body as that role, under the policies of whatever it reads. For example, the views call `my_accessible_resources()`, which reads `ResourceAccess` as the caller.
3. Trigger functions need no grant. Postgres checks EXECUTE when the trigger is created, not when it fires.
4. A `SECURITY DEFINER` function that clients can call must check the caller's access itself, because it skips RLS. Don't rely on capping a permission with `least(...)`: `LEAST` ignores NULL, so a caller with no access (NULL) gets the other argument.
5. A helper that clients can call may reveal only facts about the caller, facts about resources the caller can read, or facts about identities whose owner made them public.

`read_node_link` has no caller to check for rules 4 and 5: whoever has the key may read the node.

One helper doesn't follow rule 5 yet. `file_exists` says whether any space holds a file with a given hash; the caller must already know the hash.

### Functions `anon` can execute

| Function               | Why                                                                                                                                                                                      |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `get_secret_token`     | The website's `/auth/token` route, which hands a plugin's session to a browser that isn't logged in yet. The token is 12 random bytes, single use, with a 45-second expiry for this flow |
| `my_user_accounts`     | Public access: base of the views and helpers                                                                                                                                             |
| `my_identity_accounts` | Public access: the `my_accounts` view and the account helpers                                                                                                                            |
| `my_space_ids`         | `Space` select policy; `anon` can read `Space`. Public access: the `my_*` views and the other select policies                                                                            |
| `file_access`          | Public access: the storage read policy on the `assets` bucket                                                                                                                            |
| `read_node_link`       | [Sharing a node by link](#sharing-a-node-by-link): the website opens a link without a login. The key is a random UUID                                                                    |
| `mcp_guard`            | PostgREST runs it before every request, as the request's role. It doesn't write, and `anon` tokens have no `session_id`, so it returns at once                                           |

All other `SECURITY DEFINER` functions, and the functions that write, are executable by `authenticated` only. Trigger functions, and `is_last_local_reference` (which only triggers call), are executable by neither role.

`in_space` is not executable by `anon`. Only write paths reach it as the caller, and `anon`'s reads use `my_space_ids`.

`anon` holds only `SELECT` on the contributor tables.

### The `mcp_reader` role

A plugin can hand a session of its space account over to an MCP (ENG-2526). The session token also works against Supabase directly, so the database refuses its writes: its token names the role `mcp_reader` instead of `authenticated`.

The plugin's handoff helper signs in a second session as the space account and registers it with `register_mcp_session`, which records it in `mcp_session` (ENG-2566). From then on, three things keep it read-only (ENG-2528):

- The access token hook `mcp_access_token_hook` runs on every token issue and refresh. When the token's `session_id` is in `mcp_session`, it sets `role` to `mcp_reader`. A session's first token is issued before it registers, so it says `authenticated`: the helper refreshes after registering and hands over only the new refresh token.
- PostgREST runs `mcp_guard` before every request (`pgrst.db_pre_request` on `authenticator`, set in migration 20261213095520). It refuses a session in `mcp_session` whose token doesn't name `mcp_reader`. That covers the token from before registration, and every token if the hook is switched off.
- Storage doesn't run `mcp_guard`, so the three write policies on `storage.objects` refuse `is_mcp_session()` themselves.

`features/mcpSessionRole.feature` checks all three. The hook and the guard run for every user, so an error in either blocks every sign-in or every request: each is one primary-key lookup on `mcp_session`.

The role limits only what goes through the database or Storage as the caller. Supabase Auth ignores it, so a handed-over session could otherwise set a new password for the space account and lock the plugins out. Auth therefore requires the current password for every password change (see [Requiring the current password](#requiring-the-current-password)). The `create-group` edge function doesn't check the role yet: it writes with the service role for any logged-in token.

The policies on the tables and views it reads have no `TO` clause, so they apply to `mcp_reader`, and its reads follow the space account's current access. The default privileges don't cover it, so it holds only what `supabase/schemas/mcp_reader.sql` grants:

- `SELECT` on the views that retrieval reads: `my_spaces`, `my_concepts`, `my_contents`, `my_documents`, `my_accounts` and `my_file_references`.
- `SELECT` on `ResourceAccess`, because the views call `my_accessible_resources`, which reads it as the caller (rule 2).
- `EXECUTE` on the functions below.

| Function                                                                                                                                                                                               | Why                                                   |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------- |
| `my_space_ids`, `my_user_accounts`, `my_identity_accounts`, `my_accessible_resources`                                                                                                                  | The views call them                                   |
| `everyone_uid`                                                                                                                                                                                         | The `ResourceAccess` select policy calls it           |
| `schema_of_concept`, `instances_of_schema`, `concept_in_relations`, `concepts_of_relation`, `content_of_concept`, `author_of_concept`, `document_of_content`, `author_of_content`, on the `my_*` views | Computed relationships that retrieval's selects embed |
| `mcp_guard`                                                                                                                                                                                            | PostgREST runs it before every request                |

It holds no `INSERT`, `UPDATE` or `DELETE`, no privilege on the tables other than `ResourceAccess`, and no `EXECUTE` on a function that writes, including `get_secret_token`. Rule 1 applies to it: a view or policy it reads that starts calling a new function fails with a permission error until the function is granted. `features/mcpReader.feature` compares the role's privileges with these lists, so a new grant must be added there too.

It can list `my_file_references` but can't fetch the files: the storage read policy `storage_select_assets_access` names `anon` and `authenticated` only, and `file_access` is not on its list.

A role belongs to the whole database cluster, not to a schema, and the schema files can only declare its creation. The migration also grants it to `authenticator`, so the REST layer can switch to it, and sets its statement timeout.

#### Enabling the access token hook

`config.toml` enables the hook locally. The hosted project needs it set by hand, once:

1. Apply the migrations, so `public.mcp_access_token_hook` and the `pgrst.db_pre_request` setting exist.
2. In the dashboard, open Authentication > Hooks, add "Customize Access Token (JWT) Claims", choose "Postgres", and pick the schema `public` and the function `mcp_access_token_hook`.
3. Check it: register a session, refresh it, and decode its access token. `role` must be `mcp_reader`, and a plugin session's must stay `authenticated`.

If the hook is off, `mcp_guard` and the Storage write policies refuse handed-over sessions' requests and file writes, so the MCP can't read either until it is back on.

#### Requiring the current password

Auth's "Secure password change" setting asks for reauthentication only from sessions older than 24 hours, so it doesn't stop a fresh handed-over session. "Require current password" applies to every session; the plugins never change the space password, so it doesn't affect them.

`config.toml` sets both (`secure_password_change` and `require_current_password` under `[auth.email]`), but the CLI passes `require_current_password` to the local auth server only from version 3.1. The hosted project needs both turned on by hand, once, in the dashboard's email auth settings or through the Management API (`security_update_password_require_reauthentication` and `security_update_password_require_current_password`).

### Grants made for public access

`anon` reads public nodes, their files and their authors (ENG-1837). For this it holds the "Public access" entries above, `SELECT` on `Space`, `Concept`, `Content`, `Document`, `FileReference`, `ResourceAccess`, the contributor tables and the views, and the storage read policy `storage_select_assets_access`. The tables' select policies decide which rows it sees, with the same filter as the views. `anon` can't execute the functions that write, except `get_secret_token`. Keep them: rule 1 means that removing one fails those queries with a permission error. `features/publicAccess.feature` checks what a visitor sees.

## Supabase advisor findings that remain

Supabase runs two advisors on the database, one for security and one for performance. Both check shapes, not behaviour, so some of their findings are expected and stay.

### Security advisor

It flags any view that bypasses RLS, any view that reads `auth.users`, any policy whose condition is always true, and any `SECURITY DEFINER` function a client role can execute. It can't tell whether a function or view leaks anything. These findings are expected:

- `mcp_session_auth_admin_select_policy` (`rls_policy_always_true`). It applies only to `supabase_auth_admin`, which runs the access token hook. That role can't use the select policy for clients, because `auth.uid()` is null when Auth calls the hook.
- `my_groups` reads `auth.users` (`auth_users_exposed` and `security_definer_view`). Groups are rows in `auth.users`, with the synthetic email `{group name}@groups.discoursegraphs.com` set by the `create-group` edge function. The view returns only the id and name of the groups the current user belongs to; `anon` gets no rows. It must run as its owner, because clients can't read `auth.users`. This stays.
- The other eight `my_*` views (`security_definer_view`). This is the speed workaround described above.
- `accounts_in_my_partial_spaces` (`security_definer_view`). It runs as its owner on purpose, to read `LocalAccess` below `reader` (see above). It stays.
- `anon_security_definer_function_executable` for the `SECURITY DEFINER` functions in the table above.
- `authenticated_security_definer_function_executable` for the policy helpers and for the functions that clients call directly: `create_account_in_space`, `upsert_accounts_in_space`, `file_exists`, `create_secret_token`, `get_secret_token`, `accept_group_invitation`, `register_mcp_session` (the plugin's handoff helper registers the new session with it), `get_node_link`, `set_node_link_enabled`, `list_link_shared_node_ids`. Also for `upsert_account_in_space`: no client calls it, but `upsert_content` and `upsert_documents` run as the caller, so the caller needs `EXECUTE`.
- `dg_private.node_link_share` has RLS and no policy (`rls_enabled_no_policy`, at info level). No client role may read or write it directly (see [Sharing a node by link](#sharing-a-node-by-link)).

### Performance advisor

These findings are expected:

- `FileReference_content_fkey` (`unindexed_foreign_keys`). Deleting a `Content` row looks up its `FileReference` rows through the primary key `(source_local_id, space_id, filepath)`. The advisor flags it only because the key's column order differs from the foreign key's.
- The foreign keys from `AgentIdentifier.account_id`, `LocalAccess.space_id`, `SpaceAccess.space_id`, `concept_contributors.contributor_id` and `content_contributors.contributor_id` (`unindexed_foreign_keys`). Only deleting an account or a space would use an index on them, and both are rare. Revisit if either becomes routine.
- The foreign keys from `Concept.author_id`, `Content.author_id`, `Content.creator_id` and `Document.author_id` (`unindexed_foreign_keys`). An index would help account deletion and queries by author, neither of which is in use yet, and every sync insert would pay for it. Decide when the first feature that needs one is planned, measured against its queries. A composite index such as `(space_id, author_id)` may fit better, since reads are already scoped to a list of spaces.
- `Content_text` (`unused_index`). Kept for database searches on content text, which are planned but not yet used.

Any other finding from either advisor is new, and should be fixed or added here with its reason.

## Checklist for changes

- New table: enable RLS, because `authenticated` can read and write it by default. Write policies for each operation, and grant `anon` only what anonymous readers need. Add visibility scenarios to `features/`, like `features/conceptAccess.feature`.
- New table that clients must not reach directly: put it in `dg_private`, enable RLS without a policy, and grant client roles nothing.
- New policy: wrap calls that don't depend on the row in `(SELECT ...)`. Write `(SELECT auth.uid())`, not `auth.uid()`. Don't pass a row column to a helper that sets `search_path`. If the policy reads another table directly, remember that table's own select policy filters what it sees.
- New `PlatformAccount` column: decide whether clients may read or write it, and add it to the per-column grants if so.
- New `SECURITY DEFINER` function: set `search_path = ''`, check the caller's access inside it (rule 4), grant it only to the roles that call it, and add a comment saying who that is.
- New function that `anon` reaches, directly, through a policy or through a view: grant it to `anon` in its schema file and in the migration.
- New function that retrieval reaches through an MCP session, directly, through a policy or through a view: grant it to `mcp_reader` in `supabase/schemas/mcp_reader.sql` and in the migration, and add it to the list in `features/mcpReader.feature`. It must not write.
- New trigger function: revoke it from `authenticated`.
- New write path that doesn't go through PostgREST, such as a Storage policy: refuse handed-over sessions with `NOT public.is_mcp_session()`, because `mcp_guard` doesn't run there.
- New or changed view: keep existing names and columns, and mirror the table's access rules. Revoke `INSERT`, `UPDATE` and `DELETE` from `authenticated`, and grant `SELECT` to `anon` if anonymous readers need it.
- New definer view: filter by the caller, set `security_barrier`, and return only what every caller may already see, including through row counts.
- Before merging, run the cucumber suite and compare both Supabase advisors' lists with the findings above.

## History

- ENG-950, ENG-1433, ENG-1435: the `my_*` views, introduced to avoid per-row policy costs.
- ENG-2344, ENG-2359: the views rewritten with InitPlans.
- ENG-2368: write privileges revoked on the updatable views.
- ENG-1480, ENG-2436: Supabase findings reviewed and documented.
- ENG-2438: joining a group limited to its admins, and `group_exists` removed.
- ENG-2439: `upsert_account_in_space` requires editor access and grants no `SpaceAccess`.
- ENG-2441: `dg_account` and `metadata` removed from `my_accounts` and hidden on `PlatformAccount`.
- ENG-2442: function grants made explicit, and new functions no longer executable by `anon`.
- ENG-2443, ENG-2446: policies moved to the InitPlan form, and `can_access_account`, `can_view_concept`, `can_view_content`, `account_in_shared_space`, `unowned_account_in_shared_space` and `is_my_account` removed.
- ENG-2447: account columns granted individually, and `LocalAccess` writes checked against the row's space.
- ENG-2448: the unused `access_token` table removed.
- ENG-2466: default privileges set in `base.sql` instead of taken from the Supabase image, and every existing object's grants made explicit. Client roles lost `TRUNCATE`, `REFERENCES`, `TRIGGER` and `MAINTAIN`, write privileges on the views, and `UPDATE` on sequences. `anon` lost its writes on `Space` and `EXECUTE` on the functions that write. `authenticated` lost `INSERT` on `Space`, since only create-space creates spaces, and `space_insert_policy` was removed.
- ENG-1837: the everyone pseudo-user, `my_identity_accounts`, and the `anon` grants for public access.
- ENG-2526: the read-only `mcp_reader` role and its function allowlist.
- ENG-2566: the `mcp_session` registry of handed-over sessions.
- ENG-2528: the access token hook that gives handed-over sessions `mcp_reader`, the `mcp_guard` pre-request check, and the Storage write policies' `is_mcp_session()` check.
- ENG-2527: password changes require the current password, so a handed-over session can't replace the space login.
- ENG-2608: the private schema `dg_private`, and sharing a node by link.
