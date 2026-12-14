CREATE TABLE IF NOT EXISTS public.mcp_session (
    session_id UUID PRIMARY KEY REFERENCES auth.sessions(id) ON DELETE CASCADE,
    account_id UUID NOT NULL,
    label TEXT NOT NULL,
    created TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.mcp_session OWNER TO "postgres";

COMMENT ON TABLE public.mcp_session IS 'Sessions of a space account that a plugin handed over to an MCP. A row disappears with its session.';
COMMENT ON COLUMN public.mcp_session.session_id IS 'The handed-over session, as in the session_id claim of its tokens';
COMMENT ON COLUMN public.mcp_session.account_id IS 'The space account (auth user) that owns the session';
COMMENT ON COLUMN public.mcp_session.label IS 'A name the user chose for the MCP, such as "Laptop MCP"';
COMMENT ON COLUMN public.mcp_session.created IS 'When the session was registered';

-- Rows are only written by register_mcp_session; clients only read their own.
REVOKE INSERT, UPDATE, DELETE ON TABLE public.mcp_session FROM authenticated;

ALTER TABLE public.mcp_session ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS mcp_session_select_policy ON public.mcp_session;
CREATE POLICY mcp_session_select_policy ON public.mcp_session FOR SELECT USING (account_id = (SELECT auth.uid()));

-- The plugin's handoff helper calls this with the new session, before handing it over.
-- Reading the IDs from the caller's token means a session can only register itself.
CREATE OR REPLACE FUNCTION public.register_mcp_session(label TEXT) RETURNS VOID
SECURITY DEFINER
SET search_path = ''
LANGUAGE plpgsql AS $$
DECLARE
    v_account_id UUID := auth.uid();
    v_session_id UUID := (auth.jwt() ->> 'session_id')::UUID;
BEGIN
    IF v_account_id IS NULL OR v_session_id IS NULL THEN
        RAISE EXCEPTION 'register_mcp_session needs a signed-in session' USING ERRCODE = 'insufficient_privilege';
    END IF;
    INSERT INTO public.mcp_session (session_id, account_id, label)
    VALUES (v_session_id, v_account_id, register_mcp_session.label);
END;
$$;

-- Supabase Auth calls this on every token issue and refresh, as supabase_auth_admin.
-- An error here blocks every sign-in, so it stays one primary-key lookup.
CREATE OR REPLACE FUNCTION public.mcp_access_token_hook(event JSONB) RETURNS JSONB
STABLE
SET search_path = ''
LANGUAGE plpgsql AS $$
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
$$;

GRANT USAGE ON SCHEMA public TO supabase_auth_admin;
REVOKE EXECUTE ON FUNCTION public.mcp_access_token_hook FROM authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.mcp_access_token_hook TO supabase_auth_admin;
GRANT SELECT ON TABLE public.mcp_session TO supabase_auth_admin;
-- auth.uid() is null when Auth calls the hook, so the select policy above shows it no rows.
DROP POLICY IF EXISTS mcp_session_auth_admin_select_policy ON public.mcp_session;
CREATE POLICY mcp_session_auth_admin_select_policy ON public.mcp_session FOR SELECT TO supabase_auth_admin USING (true);

-- Whether the caller's token belongs to a handed-over session, whatever role it names.
CREATE OR REPLACE FUNCTION public.is_mcp_session() RETURNS BOOLEAN
STABLE
SET search_path = ''
LANGUAGE sql AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.mcp_session
        WHERE session_id = (auth.jwt() ->> 'session_id')::UUID
    );
$$;

-- PostgREST runs this before every request (pgrst.db_pre_request, set in migration 20261213095520).
-- It refuses a handed-over session that isn't running as mcp_reader, such as when the hook is off.
CREATE OR REPLACE FUNCTION public.mcp_guard() RETURNS VOID
STABLE
SET search_path = ''
LANGUAGE plpgsql AS $$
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
$$;

-- Every role PostgREST switches to runs the guard; mcp_reader's grant is in mcp_reader.sql.
GRANT EXECUTE ON FUNCTION public.mcp_guard TO anon;
