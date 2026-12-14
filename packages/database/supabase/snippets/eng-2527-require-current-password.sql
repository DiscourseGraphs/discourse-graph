-- ENG-2527: a session token alone must not replace a user's password.
-- Run the whole script in Studio's SQL editor after setting api_url, anon_key and service_key in the DO block.
--   api_url is the Auth API as the database reaches it:
--     native stack  http://127.0.0.1:54321
--     Docker stack  http://supabase_kong_discourse-graphs:8000
--   anon_key / service_key are the publishable and secret (or anon / service_role) keys from `supabase status`.
-- Studio saves edits back to this file, so don't commit it with keys filled in. On the hosted
-- project, paste the script into a new unsaved query instead, so the secret key isn't kept in saved snippets.
-- Pass on every row needs "require current password" on in the auth server; on CLI 2.122 locally rows 2-5 fail.

-- Setup 1: the http extension lets SQL call the Auth API, the same endpoints the plugins and an MCP client use.
-- Remember whether it was already installed, so the cleanup at the end removes it only if this script added it.
drop table if exists pg_temp.eng2527_http_preinstalled;
create temp table eng2527_http_preinstalled as
  select exists (select 1 from pg_extension where extname = 'http') as preinstalled;
create extension if not exists http with schema extensions;

-- Setup 2: one helper per Auth API call. `apikey` gets the request past the gateway;
-- `bearer`, when given, is the session token the call acts as. pg_temp drops it when the session ends.
create or replace function pg_temp.auth_call(
  method text, url text, anon_key text, bearer text, body jsonb
) returns extensions.http_response language sql as $$
  select extensions.http((
    method, url,
    array[extensions.http_header('apikey', anon_key)]
      || case when bearer is null then array[]::extensions.http_header[]
         else array[extensions.http_header('Authorization', 'Bearer ' || bearer)] end,
    'application/json', body::text
  )::extensions.http_request)
$$;

-- Setup 3: a temporary table collects one row per check; the last statement prints it.
drop table if exists pg_temp.eng2527_result;
create temp table eng2527_result (
  step int, check_name text, expected text, actual text, pass boolean
);

do $$
declare
  api_url constant text := 'http://127.0.0.1:54321';
  anon_key constant text := 'PASTE_PUBLISHABLE_OR_ANON_KEY';
  service_key constant text := 'PASTE_SECRET_OR_SERVICE_ROLE_KEY';
  -- A random throwaway user, so repeated runs never collide.
  test_email constant text := 'eng2527-' || substr(md5(random()::text), 1, 8) || '@example.com';
  original_password constant text := 'original-' || md5(random()::text);
  new_password constant text := 'replaced-' || md5(random()::text);
  r extensions.http_response;
  test_user_id uuid;
  token text;
  code text;
begin
  -- Create the test user through the admin API, already email-confirmed.
  -- Studio runs the whole script as one transaction, so a user inserted with SQL would be invisible to the Auth API.
  r := pg_temp.auth_call('POST', api_url || '/auth/v1/admin/users', service_key, service_key,
    jsonb_build_object('email', test_email, 'password', original_password, 'email_confirm', true));
  if r.status <> 200 then
    raise exception 'creating the test user failed (%): %', r.status, r.content;
  end if;
  test_user_id := (r.content::jsonb ->> 'id')::uuid;

  begin
    -- Check 1: sign in with the password, like a plugin does. The returned access token stands in
    -- for a handed-over MCP session: the Auth API treats both as a fresh session.
    r := pg_temp.auth_call('POST', api_url || '/auth/v1/token?grant_type=password', anon_key, null,
      jsonb_build_object('email', test_email, 'password', original_password));
    token := r.content::jsonb ->> 'access_token';
    insert into eng2527_result values (1, 'fresh session signs in', '200', r.status::text, r.status = 200);

    -- Check 2 (the hole): with only the token, try to set a new password. Must be refused.
    r := pg_temp.auth_call('PUT', api_url || '/auth/v1/user', anon_key, token,
      jsonb_build_object('password', new_password));
    code := r.content::jsonb ->> 'error_code';
    insert into eng2527_result values (2, 'token alone changes password',
      'current_password_required', r.status || ' ' || coalesce(code, 'no error'),
      code is not distinct from 'current_password_required');

    -- Check 3: the token plus a guessed current password. Must also be refused.
    r := pg_temp.auth_call('PUT', api_url || '/auth/v1/user', anon_key, token,
      jsonb_build_object('password', new_password, 'current_password', 'wrong-password'));
    code := r.content::jsonb ->> 'error_code';
    insert into eng2527_result values (3, 'token + wrong current password',
      'current_password_invalid', r.status || ' ' || coalesce(code, 'no error'),
      code is not distinct from 'current_password_invalid');

    -- Check 4: the plugins' password still works, so checks 2 and 3 changed nothing.
    r := pg_temp.auth_call('POST', api_url || '/auth/v1/token?grant_type=password', anon_key, null,
      jsonb_build_object('email', test_email, 'password', original_password));
    insert into eng2527_result values (4, 'original password still signs in', '200',
      r.status::text, r.status = 200);

    -- Check 5: someone who knows the current password can still change it, so the lock isn't a blanket ban.
    r := pg_temp.auth_call('PUT', api_url || '/auth/v1/user', anon_key, token,
      jsonb_build_object('password', new_password, 'current_password', original_password));
    insert into eng2527_result values (5, 'owner with current password can change it', '200',
      r.status || ' ' || coalesce(r.content::jsonb ->> 'error_code', ''), r.status = 200);
  exception when others then
    -- On any error, still remove the test user, then report the error. Through the API, because
    -- the error rolls back this transaction, and a SQL delete with it.
    perform pg_temp.auth_call('DELETE', api_url || '/auth/v1/admin/users/' || test_user_id, service_key, service_key, null);
    raise;
  end;

  -- Cleanup: deleting the user also deletes its sessions.
  perform pg_temp.auth_call('DELETE', api_url || '/auth/v1/admin/users/' || test_user_id, service_key, service_key, null);
end
$$;

-- Cleanup: drop the helper, then the http extension unless it was there before.
drop function pg_temp.auth_call;
do $$
begin
  if not (select preinstalled from eng2527_http_preinstalled) then
    drop extension http;
  end if;
end
$$;

-- Result: every row should show pass = true.
select * from eng2527_result order by step;
