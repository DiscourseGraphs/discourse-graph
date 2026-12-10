CREATE TABLE IF NOT EXISTS public.mcp_session (
    session_id UUID PRIMARY KEY REFERENCES auth.sessions (id) ON DELETE CASCADE,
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
