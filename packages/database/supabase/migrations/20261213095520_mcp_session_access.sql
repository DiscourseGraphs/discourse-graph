SET local check_function_bodies = off;

DROP POLICY "storage_delete_assets_noref" ON "storage"."objects";

DROP POLICY "storage_insert_assets_authenticated" ON "storage"."objects";

DROP POLICY "storage_update_assets_authenticated" ON "storage"."objects";

CREATE OR REPLACE FUNCTION public.is_mcp_session()
  RETURNS boolean
  LANGUAGE sql
  STABLE
  SET search_path TO ''
  AS $function$
    SELECT EXISTS (
        SELECT 1 FROM public.mcp_session
        WHERE session_id = (auth.jwt() ->> 'session_id')::UUID
    );
$function$;

REVOKE ALL ON FUNCTION "public"."is_mcp_session"() FROM PUBLIC, "anon";

CREATE OR REPLACE FUNCTION public.mcp_access_token_hook (
  event jsonb
)
  RETURNS jsonb
  LANGUAGE plpgsql
  STABLE
  SET search_path TO ''
  AS $function$
BEGIN
    IF event #>> '{claims,role}' = 'authenticated' AND EXISTS (
        SELECT 1 FROM public.mcp_session
        WHERE session_id = (event #>> '{claims,session_id}')::UUID
            AND account_id = (event ->> 'user_id')::UUID
    ) THEN
        RETURN jsonb_set(event, '{claims,role}', '"mcp_reader"');
    END IF;
    RETURN event;
END;
$function$;

REVOKE ALL ON FUNCTION "public"."mcp_access_token_hook"(jsonb) FROM PUBLIC, "anon", "authenticated", "service_role";

CREATE OR REPLACE FUNCTION public.mcp_guard()
  RETURNS void
  LANGUAGE plpgsql
  STABLE
  SET search_path TO ''
  AS $function$
BEGIN
    -- A separate statement, so mcp_reader returns before PL/pgSQL resolves auth.jwt(): it has no USAGE on schema auth.
    IF current_user = 'mcp_reader' THEN
        RETURN;
    END IF;
    -- anon and service-role tokens have no session_id, and anon can't read mcp_session.
    IF auth.jwt() ->> 'session_id' IS NULL THEN
        RETURN;
    END IF;
    IF public.is_mcp_session() THEN
        RAISE EXCEPTION 'A session handed over to an MCP is read-only, but its token does not name mcp_reader'
            USING ERRCODE = 'insufficient_privilege';
    END IF;
END;
$function$;

CREATE POLICY "mcp_session_auth_admin_select_policy" ON "public"."mcp_session"
  FOR SELECT
  TO "supabase_auth_admin"
  USING (true);

CREATE POLICY "storage_delete_assets_noref" ON "storage"."objects"
  FOR DELETE
  TO "authenticated"
  USING (((bucket_id = 'assets'::text) AND (NOT (SELECT public.is_mcp_session())) AND (NOT (EXISTS ( SELECT true
   FROM public."FileReference"
  WHERE (("FileReference".filehash)::text = objects.name)
 LIMIT 1)))));

CREATE POLICY "storage_insert_assets_authenticated" ON "storage"."objects"
  FOR INSERT
  TO "authenticated"
  WITH CHECK (((bucket_id = 'assets'::text) AND (NOT (SELECT public.is_mcp_session()))));

CREATE POLICY "storage_update_assets_authenticated" ON "storage"."objects"
  FOR UPDATE
  TO "authenticated"
  USING (((bucket_id = 'assets'::text) AND (NOT (SELECT public.is_mcp_session()))));

GRANT EXECUTE ON FUNCTION "public"."is_mcp_session"() TO "authenticated";

REVOKE ALL ON FUNCTION "public"."is_mcp_session"() FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."is_mcp_session"() TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."is_mcp_session"() TO "service_role";

REVOKE ALL ON FUNCTION "public"."mcp_access_token_hook"(jsonb) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."mcp_access_token_hook"(jsonb) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."mcp_access_token_hook"(jsonb) TO "supabase_auth_admin";

REVOKE ALL ON FUNCTION "public"."mcp_guard"() FROM PUBLIC;

GRANT EXECUTE ON FUNCTION "public"."mcp_guard"() TO "anon", "authenticated", "mcp_reader";

REVOKE ALL ON FUNCTION "public"."mcp_guard"() FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."mcp_guard"() TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."mcp_guard"() TO "service_role";

GRANT USAGE ON SCHEMA "public" TO "supabase_auth_admin";

REVOKE ALL ON TABLE "public"."mcp_session" FROM "supabase_auth_admin";

GRANT SELECT ON TABLE "public"."mcp_session" TO "supabase_auth_admin";

-- A role setting isn't part of the declarative schema, so only this migration sets it.
ALTER ROLE authenticator SET pgrst.db_pre_request = 'public.mcp_guard';
-- PostgREST reads role settings only when it loads its configuration.
NOTIFY pgrst, 'reload config';
