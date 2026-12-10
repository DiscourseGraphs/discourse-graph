SET local check_function_bodies = off;

CREATE TABLE "public"."mcp_session" (
  "session_id" uuid                     NOT NULL,
  "account_id" uuid                     NOT NULL,
  "label"      text                     NOT NULL,
  "created"    timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mcp_session_pkey" PRIMARY KEY (session_id)
);

ALTER TABLE "public"."mcp_session"
  ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE "public"."mcp_session" FROM "anon";

CREATE OR REPLACE FUNCTION public.register_mcp_session (
  label text
)
  RETURNS void
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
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
$function$;

REVOKE ALL ON FUNCTION "public"."register_mcp_session"(text) FROM PUBLIC, "anon";

ALTER TABLE "public"."mcp_session"
  ADD CONSTRAINT "mcp_session_session_id_fkey" FOREIGN KEY (session_id) REFERENCES auth.sessions(id) ON DELETE CASCADE;

CREATE POLICY "mcp_session_select_policy" ON "public"."mcp_session"
  FOR SELECT
  TO PUBLIC
  USING ((account_id = ( SELECT auth.uid() AS uid)));

COMMENT ON COLUMN "public"."mcp_session"."account_id" IS 'The space account (auth user) that owns the session';

COMMENT ON COLUMN "public"."mcp_session"."created" IS 'When the session was registered';

COMMENT ON COLUMN "public"."mcp_session"."label" IS 'A name the user chose for the MCP, such as "Laptop MCP"';

COMMENT ON COLUMN "public"."mcp_session"."session_id" IS 'The handed-over session, as in the session_id claim of its tokens';

COMMENT ON TABLE "public"."mcp_session" IS 'Sessions of a space account that a plugin handed over to an MCP. A row disappears with its session.';

GRANT EXECUTE ON FUNCTION "public"."register_mcp_session"(text) TO "authenticated";

REVOKE ALL ON FUNCTION "public"."register_mcp_session"(text) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."register_mcp_session"(text) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."register_mcp_session"(text) TO "service_role";

REVOKE ALL ON TABLE "public"."mcp_session" FROM "authenticated";

GRANT SELECT ON TABLE "public"."mcp_session" TO "authenticated";

REVOKE ALL ON TABLE "public"."mcp_session" FROM "postgres";

GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE "public"."mcp_session" TO "postgres";

GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE "public"."mcp_session" TO "service_role";
