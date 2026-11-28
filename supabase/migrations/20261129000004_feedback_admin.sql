-- =============================================================================
-- Migration: 20261129000004_feedback_admin.sql  (v1.6.0)
-- In-app feedback (1 per user per rolling 24h) and an owner-only admin view.
--
--   public.feedback        own rows readable (RLS), no direct writes
--   app_private.admins     who is an admin (this migration inserts NOBODY)
--   submit_feedback        validated insert, rate limited
--   my_feedback_cooldown   when the caller may send again (own data only)
--   am_i_admin             UI hint only; every admin RPC checks for itself
--   admin_stats            aggregates only (no ids, names, usernames, emails)
--   admin_list_feedback    feedback inbox (username if set, never email)
--   admin_set_feedback_status
--   export_my_data         recreated from its latest definition
--                          (20261129000001_friend_request_privacy.sql) + feedback
--
-- "Day" in admin_stats is the UTC calendar day of app_private.now().
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Tables
-- -----------------------------------------------------------------------------
create table if not exists public.feedback (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users (id) on delete cascade,
  category     text not null check (category in ('bug', 'suggestion', 'other')),
  message      text not null check (char_length(message) between 10 and 1000),
  app_version  text check (app_version is null or char_length(app_version) <= 20),
  device       text check (device is null or char_length(device) <= 200),
  status       text not null default 'new' check (status in ('new', 'reviewed', 'resolved')),
  created_at   timestamptz not null default app_private.now(),
  emailed_at   timestamptz
);

create index if not exists feedback_user_created_idx on public.feedback (user_id, created_at desc);
create index if not exists feedback_status_created_idx on public.feedback (status, created_at desc);

alter table public.feedback enable row level security;

drop policy if exists feedback_select_own on public.feedback;
create policy feedback_select_own on public.feedback
  for select to authenticated using (user_id = auth.uid());

revoke all on table public.feedback from anon, authenticated, public;
grant select on table public.feedback to authenticated;

-- The notify-feedback Edge Function (service role, server side only) reads a
-- row and stamps emailed_at. service_role does not exist on plain Postgres.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant select, update (emailed_at) on table public.feedback to service_role;
  end if;
end $$;

create table if not exists app_private.admins (
  user_id     uuid primary key references auth.users (id) on delete cascade,
  created_at  timestamptz not null default now()
);
alter table app_private.admins enable row level security;  -- no policies: nobody reads it directly
revoke all on table app_private.admins from anon, authenticated, public;

-- -----------------------------------------------------------------------------
-- 2. Helpers
-- -----------------------------------------------------------------------------
create or replace function app_private.is_admin(p_uid uuid)
returns boolean
language sql stable
as $$
  select p_uid is not null and exists (select 1 from app_private.admins where user_id = p_uid)
$$;

create or replace function app_private.require_admin()
returns uuid
language plpgsql stable
as $$
declare v_uid uuid := app_private.require_uid();
begin
  if not app_private.is_admin(v_uid) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return v_uid;
end;
$$;

-- Remove control characters (keeps \n), normalise CRLF, trim.
create or replace function app_private.clean_text(p_text text, p_keep_newlines boolean)
returns text
language sql immutable
as $$
  select btrim(
    case when p_keep_newlines
      then regexp_replace(replace(coalesce(p_text, ''), E'\r\n', E'\n'), E'[\\x01-\\x09\\x0B-\\x1F\\x7F]', '', 'g')
      else regexp_replace(coalesce(p_text, ''), E'[\\x01-\\x1F\\x7F]', '', 'g')
    end)
$$;

create or replace function app_private.feedback_next_allowed(p_uid uuid)
returns timestamptz
language sql stable
as $$
  select max(created_at) + interval '24 hours'
    from public.feedback
   where user_id = p_uid and created_at > app_private.now() - interval '24 hours'
$$;

-- -----------------------------------------------------------------------------
-- 3. submit_feedback
-- -----------------------------------------------------------------------------
create or replace function public.submit_feedback(p_category text, p_message text,
                                                  p_app_version text, p_device text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid      uuid := app_private.require_uid();
  v_category text := lower(btrim(coalesce(p_category, '')));
  v_message  text := app_private.clean_text(p_message, true);
  v_version  text := nullif(app_private.clean_text(p_app_version, false), '');
  v_device   text := nullif(app_private.clean_text(p_device, false), '');
  v_id       uuid;
begin
  if v_category not in ('bug', 'suggestion', 'other') then
    raise exception 'Category must be bug, suggestion or other' using errcode = '22023';
  end if;
  if char_length(v_message) < 10 then
    raise exception 'Feedback must be at least 10 characters' using errcode = '22023';
  end if;
  if char_length(v_message) > 1000 then
    raise exception 'Feedback must be at most 1000 characters' using errcode = '22023';
  end if;
  if v_version is not null and v_version !~ '^[0-9A-Za-z.+-]{1,20}$' then
    raise exception 'Invalid app version' using errcode = '22023';
  end if;
  if v_device is not null and char_length(v_device) > 200 then
    raise exception 'Device description must be at most 200 characters' using errcode = '22023';
  end if;

  -- one submission per user per rolling 24h; the lock serialises parallel calls
  perform pg_advisory_xact_lock(hashtextextended('feedback:' || v_uid::text, 0));
  if app_private.feedback_next_allowed(v_uid) is not null then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;

  insert into public.feedback (user_id, category, message, app_version, device, created_at)
  values (v_uid, v_category, v_message, v_version, v_device, app_private.now())
  returning id into v_id;

  return v_id;
end;
$$;

-- When the caller may send feedback again (null = now).
create or replace function public.my_feedback_cooldown()
returns timestamptz
language plpgsql stable
security definer
set search_path = public
as $$
declare v_uid uuid := app_private.require_uid();
begin
  return app_private.feedback_next_allowed(v_uid);
end;
$$;

-- -----------------------------------------------------------------------------
-- 4. Admin RPCs
-- -----------------------------------------------------------------------------
create or replace function public.am_i_admin()
returns boolean
language plpgsql stable
security definer
set search_path = public
as $$
declare v_uid uuid := app_private.require_uid();
begin
  return app_private.is_admin(v_uid);
end;
$$;

create or replace function public.admin_stats(p_days int default 30)
returns jsonb
language plpgsql stable
security definer
set search_path = public
as $$
declare
  v_today date;
  v_from  date;
begin
  perform app_private.require_admin();
  if p_days is null or p_days not between 1 and 90 then
    raise exception 'Days must be between 1 and 90' using errcode = '22023';
  end if;
  v_today := (app_private.now() at time zone 'UTC')::date;
  v_from  := v_today - (p_days - 1);

  return jsonb_build_object(
    'days', p_days,
    'from', v_from,
    'to', v_today,
    'totals', jsonb_build_object(
      'users', (select count(*) from public.profiles),
      'activeUsers7d', (select count(distinct user_id) from public.prayer_logs
                         where log_date between v_today - 6 and v_today),
      'prayerLogs', (select count(*) from public.prayer_logs where status is not null),
      'feedbackNew', (select count(*) from public.feedback where status = 'new'),
      'feedbackTotal', (select count(*) from public.feedback),
      'listeningMinutes', (select coalesce(sum(seconds), 0) / 60 from public.quran_listen_logs)
    ),
    'series', (
      select jsonb_agg(jsonb_build_object(
               'date', g.d::date,
               'signups', (select count(*) from public.profiles p
                            where (p.created_at at time zone 'UTC')::date = g.d::date),
               'activeUsers', (select count(distinct l.user_id) from public.prayer_logs l
                                where l.log_date = g.d::date),
               'prayerLogs', (select count(*) from public.prayer_logs l
                               where l.log_date = g.d::date and l.status is not null),
               'feedback', (select count(*) from public.feedback f
                             where (f.created_at at time zone 'UTC')::date = g.d::date))
             order by g.d)
      from generate_series(v_from, v_today, interval '1 day') g(d)
    )
  );
end;
$$;

create or replace function public.admin_list_feedback(p_status text default null,
                                                      p_limit int default 50,
                                                      p_offset int default 0)
returns jsonb
language plpgsql stable
security definer
set search_path = public
as $$
begin
  perform app_private.require_admin();
  if p_status is not null and p_status not in ('new', 'reviewed', 'resolved') then
    raise exception 'Unknown status' using errcode = '22023';
  end if;
  if p_limit is null or p_limit not between 1 and 100 then
    raise exception 'Limit must be between 1 and 100' using errcode = '22023';
  end if;
  if p_offset is null or p_offset not between 0 and 100000 then
    raise exception 'Offset must be between 0 and 100000' using errcode = '22023';
  end if;

  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', f.id, 'category', f.category, 'message', f.message,
             'appVersion', f.app_version, 'device', f.device, 'status', f.status,
             'createdAt', f.created_at, 'username', p.username)
           order by f.created_at desc, f.id)
    from (
      select * from public.feedback
       where p_status is null or status = p_status
       order by created_at desc, id
       limit p_limit offset p_offset
    ) f
    left join public.profiles p on p.id = f.user_id
  ), '[]'::jsonb);
end;
$$;

create or replace function public.admin_set_feedback_status(p_id uuid, p_status text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  perform app_private.require_admin();
  if p_status is null or p_status not in ('new', 'reviewed', 'resolved') then
    raise exception 'Unknown status' using errcode = '22023';
  end if;
  update public.feedback set status = p_status where id = p_id;
  if not found then
    raise exception 'Feedback not found' using errcode = 'P0002';
  end if;
  return jsonb_build_object('ok', true, 'id', p_id, 'status', p_status);
end;
$$;

-- -----------------------------------------------------------------------------
-- 5. export_my_data: + feedback (from 20261129000001_friend_request_privacy.sql)
-- -----------------------------------------------------------------------------
create or replace function public.export_my_data()
returns jsonb
language plpgsql stable
security definer
set search_path = public
as $$
declare
  v_uid      uuid := app_private.require_uid();
  v_settings jsonb;
begin
  select app_private.default_settings() || settings into v_settings
  from public.profiles where id = v_uid;

  return jsonb_build_object(
    'exportedAt', app_private.now(),
    'user', app_private.user_json(v_uid),
    'prayerLocation', jsonb_build_object(
      'lat', (v_settings->>'lat')::numeric,
      'lng', (v_settings->>'lng')::numeric,
      'label', coalesce(v_settings->>'locationLabel', v_settings->>'label', v_settings->>'city')
    ),
    'prayerLogs', coalesce((select jsonb_agg(to_jsonb(t) - 'user_id' order by log_date, prayer)
                            from public.prayer_logs t where user_id = v_uid), '[]'),
    'zikrLogs',   coalesce((select jsonb_agg(to_jsonb(t) - 'user_id' order by log_date, slot)
                            from public.zikr_logs t where user_id = v_uid), '[]'),
    'quranLogs',  coalesce((select jsonb_agg(to_jsonb(t) - 'user_id' order by log_date)
                            from public.quran_logs t where user_id = v_uid), '[]'),
    'listenProgress', (select to_jsonb(p) - 'user_id'
                       from public.quran_listen_progress p
                       where p.user_id = v_uid),
    'listenLogs', coalesce((select jsonb_agg(to_jsonb(t) - 'user_id' order by log_date)
                            from public.quran_listen_logs t
                            where t.user_id = v_uid), '[]'),
    'naflLogs',   coalesce((select jsonb_agg(to_jsonb(t) - 'user_id' order by log_date, name)
                            from public.nafl_logs t where user_id = v_uid), '[]'),
    'friends',    coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'username', p.username))
                            from public.profiles p where p.id in (select app_private.friend_ids(v_uid))), '[]'),
    'friendRequestsSent', coalesce((
      select jsonb_agg(
        case when r.via = 'global' then
          jsonb_build_object('username', tp.username, 'via', 'global', 'createdAt', r.created_at)
        else
          jsonb_build_object('email', r.email::text, 'via', 'email', 'createdAt', r.created_at)
        end
        order by r.created_at desc
      )
      from public.friend_requests r
      left join public.profiles tp on tp.id = r.target_user_id
      where r.requester = v_uid
    ), '[]'::jsonb),
    'blocked', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'username', p.username))
                         from public.friend_blocks b
                         join public.profiles p on p.id = b.blocked
                         where b.blocker = v_uid), '[]'),
    'challenges', coalesce((select jsonb_agg(app_private.challenge_json(c, v_uid))
                            from public.challenges c
                            where c.owner_id = v_uid or exists (
                              select 1 from public.challenge_members m
                              where m.challenge_id = c.id and m.user_id = v_uid)), '[]'),
    'challengeRewards', coalesce((select jsonb_agg(to_jsonb(t) - 'user_id')
                            from public.challenge_rewards t where user_id = v_uid), '[]'),
    'badges', app_private.badges_json(v_uid),
    'feedback', coalesce((select jsonb_agg(jsonb_build_object(
                             'category', f.category, 'message', f.message, 'status', f.status,
                             'appVersion', f.app_version, 'device', f.device, 'createdAt', f.created_at)
                           order by f.created_at)
                         from public.feedback f where f.user_id = v_uid), '[]'::jsonb)
  );
end;
$$;

-- -----------------------------------------------------------------------------
-- 6. Privileges
-- -----------------------------------------------------------------------------
revoke execute on function
  app_private.is_admin(uuid),
  app_private.require_admin(),
  app_private.clean_text(text, boolean),
  app_private.feedback_next_allowed(uuid)
from public, anon, authenticated;

revoke execute on function
  public.submit_feedback(text, text, text, text),
  public.my_feedback_cooldown(),
  public.am_i_admin(),
  public.admin_stats(int),
  public.admin_list_feedback(text, int, int),
  public.admin_set_feedback_status(uuid, text),
  public.export_my_data()
from public, anon;

grant execute on function
  public.submit_feedback(text, text, text, text),
  public.my_feedback_cooldown(),
  public.am_i_admin(),
  public.admin_stats(int),
  public.admin_list_feedback(text, int, int),
  public.admin_set_feedback_status(uuid, text),
  public.export_my_data()
to authenticated;
