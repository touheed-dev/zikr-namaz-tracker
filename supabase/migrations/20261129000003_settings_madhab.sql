-- =============================================================================
-- Migration: 20261129000003_settings_madhab.sql  (v1.5.1)
--
-- 1. Asr default. The legacy 'asr' setting could be chosen in the app, but
--    update_settings also wrote the default asr = 'standard' into every
--    profile on any save, so a stored 'standard' cannot be told apart from a
--    real choice. Since v1.4 the effective default has been madhab = 'hanafi'.
--    Profiles without an explicit madhab now store madhab = 'hanafi'.
--    People who prefer Shafi times choose it once on the Times page.
--
-- 2. Stored settings hold only what the user chose. update_settings no longer
--    merges default_settings() into the stored row and new profiles start
--    with '{}'. Every SQL reader already applies the defaults:
--      app_private.setting_bool  -> falls back to default_settings()
--        (get_leaderboard, friend_heatmap, friend_quran_streak,
--         get_global_leaderboard, send_friend_request_to_user)
--      app_private.user_json, weekly_report, export_my_data
--        -> default_settings() || settings
--    (timezone is a column, not a setting.)
--
-- Recreated from its latest definition: update_settings
--   (20261115000001_prayer_location.sql); only the final UPDATE changed.
-- =============================================================================

-- 1. Data fix (a function so the SQL tests can run the same logic) ------------
create or replace function app_private.backfill_default_madhab()
returns void
language sql
as $$
  update public.profiles
     set settings = settings || jsonb_build_object('madhab', 'hanafi')
   where not (settings ? 'madhab');
$$;

select app_private.backfill_default_madhab();
revoke execute on function app_private.backfill_default_madhab() from public, anon, authenticated;

-- 2. New profiles store only explicit choices ---------------------------------
alter table public.profiles
  alter column settings set default '{}'::jsonb;

-- 3. update_settings -----------------------------------------------------------
create or replace function public.update_settings(patch jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid   uuid := app_private.require_uid();
  k       text;
  v       jsonb;
  v_clean jsonb := '{}'::jsonb;
  v_name  text;
  v_tz    text;
  v_user  public.profiles%rowtype;
begin
  if patch is null or jsonb_typeof(patch) <> 'object' then
    raise exception 'Settings patch must be an object' using errcode = '22023';
  end if;

  select * into v_user from public.profiles where id = v_uid;

  for k, v in select * from jsonb_each(patch) loop
    if k = 'name' then
      if jsonb_typeof(v) <> 'string' or char_length(btrim(v #>> '{}')) not between 1 and 60 then
        raise exception 'Name must be 1 to 60 characters' using errcode = '22023';
      end if;
      v_name := btrim(v #>> '{}');
    elsif k = 'timezone' then
      if jsonb_typeof(v) <> 'string' or not app_private.is_valid_timezone(v #>> '{}') then
        raise exception 'Unknown timezone' using errcode = '22023';
      end if;
      v_tz := v #>> '{}';
    elsif k in ('city','country') then
      if jsonb_typeof(v) <> 'string' or char_length(btrim(v #>> '{}')) not between 1 and 80 then
        raise exception '% must be 1 to 80 characters', k using errcode = '22023';
      end if;
      v_clean := v_clean || jsonb_build_object(k, btrim(v #>> '{}'));
    elsif k = 'lat' then
      if not (jsonb_typeof(v) = 'null' or (jsonb_typeof(v) = 'number' and (v #>> '{}')::numeric between -90 and 90)) then
        raise exception 'lat must be between -90 and 90' using errcode = '22023';
      end if;
      v_clean := v_clean || jsonb_build_object(k, case when jsonb_typeof(v) = 'null' then 'null'::jsonb else to_jsonb(round((v #>> '{}')::numeric, 2)) end);
    elsif k = 'lng' then
      if not (jsonb_typeof(v) = 'null' or (jsonb_typeof(v) = 'number' and (v #>> '{}')::numeric between -180 and 180)) then
        raise exception 'lng must be between -180 and 180' using errcode = '22023';
      end if;
      v_clean := v_clean || jsonb_build_object(k, case when jsonb_typeof(v) = 'null' then 'null'::jsonb else to_jsonb(round((v #>> '{}')::numeric, 2)) end);
    elsif k in ('locationLabel', 'label') then
      if not (jsonb_typeof(v) = 'null' or (jsonb_typeof(v) = 'string' and char_length(btrim(v #>> '{}')) <= 80)) then
        raise exception '% must be at most 80 characters', k using errcode = '22023';
      end if;
      v_clean := v_clean || jsonb_build_object(k, case when jsonb_typeof(v) = 'null' then 'null'::jsonb else to_jsonb(btrim(v #>> '{}')) end);
    elsif k = 'method' then
      if jsonb_typeof(v) = 'number' then
        if (v #>> '{}')::numeric not in (1,2,3,4,5) then
          raise exception 'Method must be 1 to 5' using errcode = '22023';
        end if;
        v_clean := v_clean || jsonb_build_object(k, (v #>> '{}')::int);
      elsif jsonb_typeof(v) = 'string' then
        if lower(btrim(v #>> '{}')) not in ('karachi', 'mwl', 'isna', 'umm_al_qura', 'ummalqura', 'egyptian', 'dubai', 'singapore') then
          raise exception 'Method must be one of: karachi, mwl, isna, umm_al_qura, egyptian, dubai, singapore' using errcode = '22023';
        end if;
        v_clean := v_clean || jsonb_build_object(k, lower(btrim(v #>> '{}')));
      else
        raise exception 'Method must be 1 to 5 or valid method name' using errcode = '22023';
      end if;
    elsif k = 'asr' then
      if jsonb_typeof(v) <> 'string' or (v #>> '{}') not in ('standard','hanafi') then
        raise exception 'Asr must be standard or hanafi' using errcode = '22023';
      end if;
      v_clean := v_clean || jsonb_build_object(k, v);
    elsif k = 'madhab' then
      if jsonb_typeof(v) <> 'string' or lower(btrim(v #>> '{}')) not in ('hanafi', 'shafi') then
        raise exception 'madhab must be hanafi or shafi' using errcode = '22023';
      end if;
      v_clean := v_clean || jsonb_build_object(k, lower(btrim(v #>> '{}')));
    elsif k = 'highLat' then
      if jsonb_typeof(v) <> 'string' or lower(btrim(v #>> '{}')) not in ('none', 'middleofthenight', 'seventhofthenight', 'twilightangle', 'middle_of_the_night', 'seventh_of_the_night', 'twilight_angle') then
        raise exception 'highLat must be none, middleofthenight, seventhofthenight, or twilightangle' using errcode = '22023';
      end if;
      v_clean := v_clean || jsonb_build_object(k, lower(btrim(v #>> '{}')));
    elsif k = 'ishaEnd' then
      if jsonb_typeof(v) <> 'string' or lower(btrim(v #>> '{}')) not in ('midnight', 'fajr') then
        raise exception 'ishaEnd must be midnight or fajr' using errcode = '22023';
      end if;
      v_clean := v_clean || jsonb_build_object(k, lower(btrim(v #>> '{}')));
    elsif k = 'smartFixChoice' then
      if not (jsonb_typeof(v) = 'null' or (jsonb_typeof(v) = 'string' and (v #>> '{}') in ('alarm','buddy'))) then
        raise exception 'smartFixChoice must be alarm, buddy or null' using errcode = '22023';
      end if;
      v_clean := v_clean || jsonb_build_object(k, v);
    elsif k in ('azanAlert','jamaatNudge','azkarReminder','smartFix','shareStats',
                'shareHeatmap','shareQuran','weeklyReport','showHadith','showOnGlobal') then
      if jsonb_typeof(v) <> 'boolean' then
        raise exception '% must be true or false', k using errcode = '22023';
      end if;
      if k = 'showOnGlobal' and (v #>> '{}')::boolean and v_user.username is null then
        raise exception 'Choose a username first' using errcode = '22023';
      end if;
      v_clean := v_clean || jsonb_build_object(k, v);
    else
      raise exception 'Unknown setting: %', k using errcode = '22023';
    end if;
  end loop;

  -- Store only what the user chose; readers apply default_settings().
  update public.profiles
     set settings = settings || v_clean,
         name     = coalesce(v_name, name),
         timezone = coalesce(v_tz, timezone)
   where id = v_uid;

  return app_private.user_json(v_uid);
end;
$$;

grant execute on function public.update_settings(jsonb) to authenticated;
revoke execute on function public.update_settings(jsonb) from public, anon;
