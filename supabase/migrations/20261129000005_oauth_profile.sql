-- =============================================================================
-- Migration: 20261129000005_oauth_profile.sql  (v1.7.0)
-- Google sign-in: new auth users created through OAuth carry their name in
-- raw_user_meta_data.full_name (and usually name). Email sign-up sends name.
--
-- Recreated from its latest (only) definition in 20261111000001_schema.sql:
--   app_private.handle_new_user
-- Changes: name = name -> full_name -> email prefix -> 'Friend'; control
-- characters removed; still trimmed to 60 characters. Timezone unchanged
-- (OAuth sign-ups send none, so the default applies; the web app adopts the
-- device timezone right after the first Google sign-in).
-- =============================================================================

create or replace function app_private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  v_name text;
  v_tz   text := v_meta ->> 'timezone';
begin
  v_name := coalesce(
    nullif(btrim(regexp_replace(coalesce(v_meta ->> 'name', ''), '[[:cntrl:]]', '', 'g')), ''),
    nullif(btrim(regexp_replace(coalesce(v_meta ->> 'full_name', ''), '[[:cntrl:]]', '', 'g')), ''),
    nullif(split_part(coalesce(new.email, ''), '@', 1), ''),
    'Friend');
  v_name := left(v_name, 60);
  if not app_private.is_valid_timezone(v_tz) then
    v_tz := 'Asia/Kolkata';
  end if;
  insert into public.profiles (id, name, timezone)
  values (new.id, v_name, v_tz)
  on conflict (id) do nothing;
  return new;
end;
$$;

revoke execute on function app_private.handle_new_user() from public, anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'supabase_auth_admin') then
    grant execute on function app_private.handle_new_user() to supabase_auth_admin;
  end if;
end $$;
