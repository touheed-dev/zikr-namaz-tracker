-- =============================================================================
-- Migration: 20261129000001_friend_request_privacy.sql  (v1.5.1)
-- Friend requests sent from the global leaderboard no longer store or expose
-- the target's email address.
--
--   * friend_requests.target_user_id (new) identifies the target of a
--     via = 'global' request; email is NULL for those rows.
--   * via = 'email' requests keep the address the sender typed themselves
--     (target_user_id stays NULL, so "no account enumeration" still holds).
--   * Existing global rows: target_user_id filled from the email, then the
--     email is cleared.
--   * The email and target_user_id columns are no longer readable through a
--     direct REST select; the app reads requests only via list_friend_requests.
--
-- Functions recreated from their latest definitions:
--   send_friend_request            (20261111000002_functions.sql)
--   accept_friend_request          (20261111000002_functions.sql)
--   remove_friend                  (20261111000002_functions.sql)
--   get_global_leaderboard         (20261113000001_global_leaderboard.sql)
--   send_friend_request_to_user    (20261113000001_global_leaderboard.sql)
--   list_friend_requests           (20261113000001_global_leaderboard.sql)
--   export_my_data                 (20261115000001_prayer_location.sql)
-- block_user and delete_my_account are recreated in 20261129000002.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Schema: target_user_id, nullable email
-- -----------------------------------------------------------------------------
alter table public.friend_requests
  add column if not exists target_user_id uuid references public.profiles (id) on delete cascade;

alter table public.friend_requests
  alter column email drop not null;

-- -----------------------------------------------------------------------------
-- 2. Data fix for existing global requests (kept as a function so the SQL
--    tests can run exactly the same logic against a legacy-shaped row).
-- -----------------------------------------------------------------------------
create or replace function app_private.backfill_global_request_targets()
returns void
language plpgsql
as $$
begin
  update public.friend_requests r
     set target_user_id = u.id
    from auth.users u
   where r.via = 'global'
     and r.target_user_id is null
     and r.email is not null
     and lower(u.email) = r.email;

  -- target account no longer exists (or changed email): request is stale
  delete from public.friend_requests
   where via = 'global' and target_user_id is null;

  update public.friend_requests
     set email = null
   where via = 'global' and email is not null;
end;
$$;

select app_private.backfill_global_request_targets();

alter table public.friend_requests
  drop constraint if exists friend_requests_target_shape;
alter table public.friend_requests
  add constraint friend_requests_target_shape check (
    (via = 'global' and email is null and target_user_id is not null)
    or (via = 'email' and email is not null and target_user_id is null)
  );

create unique index if not exists friend_requests_requester_target_uniq
  on public.friend_requests (requester, target_user_id)
  where target_user_id is not null;
create index if not exists friend_requests_target_idx
  on public.friend_requests (target_user_id);

-- -----------------------------------------------------------------------------
-- 3. Direct REST reads: only non-identifying columns. Writes stay revoked.
-- -----------------------------------------------------------------------------
revoke select on table public.friend_requests from authenticated;
grant select (id, requester, via, created_at) on table public.friend_requests to authenticated;

-- -----------------------------------------------------------------------------
-- 4. Helper: delete every pending request between two users, both directions,
--    whether it was sent by email or from the global leaderboard.
-- -----------------------------------------------------------------------------
create or replace function app_private.delete_requests_between(p_a uuid, p_b uuid)
returns void
language sql
as $$
  delete from public.friend_requests r
   where (r.requester = p_a and (r.target_user_id = p_b
            or r.email = (select lower(u.email) from auth.users u where u.id = p_b)))
      or (r.requester = p_b and (r.target_user_id = p_a
            or r.email = (select lower(u.email) from auth.users u where u.id = p_a)));
$$;

-- -----------------------------------------------------------------------------
-- 5. send_friend_request (by typed email)
-- -----------------------------------------------------------------------------
create or replace function public.send_friend_request(p_email text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid     uuid := app_private.require_uid();
  v_email   text := lower(btrim(coalesce(p_email, '')));
  v_mine    text;
  v_target  uuid;
  v_generic jsonb := jsonb_build_object('ok', true,
                     'message', 'If that person has an account, they will get your request.');
begin
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or char_length(v_email) > 254 then
    raise exception 'Enter a valid email address' using errcode = '22023';
  end if;
  select lower(email) into v_mine from auth.users where id = v_uid;
  if v_email = v_mine then
    raise exception 'You cannot invite yourself' using errcode = '22023';
  end if;

  select id into v_target from auth.users where lower(email) = v_email;

  if v_target is not null and app_private.are_friends(v_uid, v_target) then
    return v_generic;  -- already friends: ignore silently
  end if;

  -- they already invited me BY EMAIL: inviting them back simply accepts.
  -- (Deliberately not done for a global request they sent me: auto-accepting
  -- would confirm that the typed email belongs to that username.)
  if v_target is not null and exists (
       select 1 from public.friend_requests where requester = v_target and email = v_mine) then
    insert into public.friendships (requester, addressee) values (v_target, v_uid)
    on conflict do nothing;
    perform app_private.delete_requests_between(v_uid, v_target);
    return jsonb_build_object('ok', true, 'message', 'You are now friends.');
  end if;

  if (select count(*) from public.friend_requests where requester = v_uid) >= 100 then
    raise exception 'Too many pending requests' using errcode = '22023';
  end if;

  insert into public.friend_requests (requester, email, via) values (v_uid, v_email, 'email')
  on conflict (requester, email) do nothing;  -- duplicates ignored
  return v_generic;
end;
$$;

-- -----------------------------------------------------------------------------
-- 6. send_friend_request_to_user (tap on the global leaderboard)
--    The target's email is never read or stored.
-- -----------------------------------------------------------------------------
create or replace function public.send_friend_request_to_user(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid     uuid := app_private.require_uid();
  v_sender  public.profiles%rowtype;
  v_target  public.profiles%rowtype;
  v_memail  text;
  v_generic jsonb := jsonb_build_object('ok', true,
                     'message', 'If that person has an account, they will get your request.');
begin
  if p_user_id is null or p_user_id = v_uid then
    raise exception 'Invalid target user' using errcode = '22023';
  end if;

  select * into v_sender from public.profiles where id = v_uid;
  if v_sender.username is null then
    raise exception 'Choose a username first' using errcode = '22023';
  end if;

  select * into v_target from public.profiles where id = p_user_id;
  if not found or v_target.username is null or not app_private.setting_bool(v_target.settings, 'showOnGlobal') then
    raise exception 'This person is not on the global leaderboard' using errcode = '22023';
  end if;

  -- Not already friends (return generic ok)
  if app_private.are_friends(v_uid, p_user_id) then
    return v_generic;
  end if;

  -- Not blocked BY the target (return same generic ok so blocking is invisible)
  if app_private.is_blocked_by(v_uid, p_user_id) then
    return v_generic;
  end if;

  select lower(email) into v_memail from auth.users where id = v_uid;

  -- If target already sent ME a GLOBAL request, accept it. Requests of the
  -- other kind are never matched here: that would link an email address to a
  -- username. Each kind is stored on its own; accepting either one clears both.
  if exists (select 1 from public.friend_requests
              where requester = p_user_id and target_user_id = v_uid) then
    insert into public.friendships (requester, addressee) values (p_user_id, v_uid)
    on conflict do nothing;
    perform app_private.delete_requests_between(v_uid, p_user_id);
    return jsonb_build_object('ok', true, 'message', 'You are now friends.');
  end if;

  -- 100-pending cap
  if (select count(*) from public.friend_requests where requester = v_uid) >= 100 then
    raise exception 'Too many pending requests' using errcode = '22023';
  end if;

  insert into public.friend_requests (requester, target_user_id, via)
  values (v_uid, p_user_id, 'global')
  on conflict (requester, target_user_id) where target_user_id is not null do nothing;

  return v_generic;
end;
$$;

-- -----------------------------------------------------------------------------
-- 7. list_friend_requests
-- via = 'global' -> { id, name/username, email: null, via: 'global' }
-- email-based   -> { id, name, email, via: 'email' }
-- -----------------------------------------------------------------------------
create or replace function public.list_friend_requests()
returns jsonb
language plpgsql stable
security definer
set search_path = public
as $$
declare
  v_uid  uuid := app_private.require_uid();
  v_mine text;
begin
  select lower(email) into v_mine from auth.users where id = v_uid;
  return jsonb_build_object(
    'incoming', coalesce((
      select jsonb_agg(
        case when r.via = 'global' then
          jsonb_build_object('id', r.id, 'name', p.username, 'email', null, 'via', 'global')
        else
          jsonb_build_object('id', r.id, 'name', p.name, 'email', u.email, 'via', 'email')
        end
        order by r.created_at desc
      )
      from public.friend_requests r
      join public.profiles p on p.id = r.requester
      join auth.users u on u.id = r.requester
      where (r.email = v_mine or r.target_user_id = v_uid)
        and not app_private.are_friends(v_uid, r.requester)
        and not app_private.is_blocked_by(r.requester, v_uid)
    ), '[]'::jsonb),
    'outgoing', coalesce((
      select jsonb_agg(
        case when r.via = 'global' then
          jsonb_build_object('id', r.id, 'username', tp.username, 'email', null, 'via', 'global')
        else
          jsonb_build_object('id', r.id, 'email', r.email::text, 'via', 'email')
        end
        order by r.created_at desc
      )
      from public.friend_requests r
      left join public.profiles tp on tp.id = r.target_user_id
      where r.requester = v_uid
    ), '[]'::jsonb)
  );
end;
$$;

-- -----------------------------------------------------------------------------
-- 8. accept_friend_request
-- -----------------------------------------------------------------------------
create or replace function public.accept_friend_request(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid  uuid := app_private.require_uid();
  v_mine text;
  v_from uuid;
begin
  select lower(email) into v_mine from auth.users where id = v_uid;
  select requester into v_from from public.friend_requests
   where id = p_id and (email = v_mine or target_user_id = v_uid);
  if v_from is null then
    raise exception 'Request not found' using errcode = 'P0002';
  end if;
  insert into public.friendships (requester, addressee) values (v_from, v_uid) on conflict do nothing;
  perform app_private.delete_requests_between(v_uid, v_from);
  return jsonb_build_object('ok', true);
end;
$$;

-- -----------------------------------------------------------------------------
-- 9. remove_friend: removes a friend (p_id = friend's user id), or declines an
--    incoming / cancels an outgoing request (p_id = request id).
-- -----------------------------------------------------------------------------
create or replace function public.remove_friend(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid  uuid := app_private.require_uid();
  v_mine text;
  v_n    int;
begin
  select lower(email) into v_mine from auth.users where id = v_uid;
  delete from public.friend_requests
   where id = p_id and (requester = v_uid or email = v_mine or target_user_id = v_uid);
  get diagnostics v_n = row_count;
  if v_n = 0 then
    delete from public.friendships
     where least(requester, addressee) = least(v_uid, p_id)
       and greatest(requester, addressee) = greatest(v_uid, p_id);
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

-- -----------------------------------------------------------------------------
-- 10. get_global_leaderboard: 'requested' = I sent this person a request from
--     the global leaderboard (matched by user id, never by email).
-- -----------------------------------------------------------------------------
create or replace function public.get_global_leaderboard(p_period text default 'week')
returns jsonb
language plpgsql stable
security definer
set search_path = public
as $$
declare
  v_uid      uuid := app_private.require_uid();
  v_from     date;
  v_to       date;
  v_opted_in boolean;
  v_my_user  text;
  v_rows     jsonb;
  v_my_rank  int;
  v_my_pts   int;
begin
  select b.from_d, b.to_d into v_from, v_to from app_private.period_bounds(v_uid, p_period) b;

  select username, app_private.setting_bool(settings, 'showOnGlobal') and username is not null
    into v_my_user, v_opted_in
    from public.profiles where id = v_uid;

  -- Compute points and ranks for all opted-in active users
  with candidates as (
    select p.id,
           p.username,
           app_private.points_between(p.id, v_from, v_to) as points,
           (select s.cur from app_private.namaz_streak(p.id) s) as streak,
           (p.id = v_uid) as is_me,
           app_private.are_friends(v_uid, p.id) as is_friend,
           -- only global requests: matching typed-email requests here would
           -- reveal which username owns an email address
           exists (
             select 1 from public.friend_requests fr
             where fr.requester = v_uid and fr.target_user_id = p.id
           ) as requested
    from public.profiles p
    where p.username is not null
      and app_private.setting_bool(p.settings, 'showOnGlobal')
      and app_private.is_user_active(p.id)
  ),
  ranked as (
    select c.*,
           dense_rank() over (order by c.points desc) as rank
    from candidates c
  )
  select
    coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', r.id,
          'username', r.username,
          'points', r.points,
          'streak', r.streak,
          'isMe', r.is_me,
          'isFriend', r.is_friend,
          'requested', r.requested
        )
        order by r.points desc, r.username asc
      )
      from (
        select * from ranked
        order by points desc, username asc
        limit 50
      ) r
    ), '[]'::jsonb),
    (select rank from ranked where is_me),
    (select points from ranked where is_me)
  into v_rows, v_my_rank, v_my_pts;

  if v_my_pts is null then
    v_my_pts := app_private.points_between(v_uid, v_from, v_to);
  end if;

  return jsonb_build_object(
    'rows', v_rows,
    'me', jsonb_build_object(
      'rank', v_my_rank,
      'points', coalesce(v_my_pts, 0),
      'optedIn', coalesce(v_opted_in, false),
      'username', v_my_user
    )
  );
end;
$$;

-- -----------------------------------------------------------------------------
-- 11. export_my_data: global sent requests resolve the username by target id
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
    'badges', app_private.badges_json(v_uid)
  );
end;
$$;

-- -----------------------------------------------------------------------------
-- 12. Privileges
-- -----------------------------------------------------------------------------
revoke execute on function app_private.backfill_global_request_targets(),
  app_private.delete_requests_between(uuid, uuid)
  from public, anon, authenticated;

revoke execute on function
  public.send_friend_request(text),
  public.send_friend_request_to_user(uuid),
  public.list_friend_requests(),
  public.accept_friend_request(uuid),
  public.remove_friend(uuid),
  public.get_global_leaderboard(text),
  public.export_my_data()
from public, anon;

grant execute on function
  public.send_friend_request(text),
  public.send_friend_request_to_user(uuid),
  public.list_friend_requests(),
  public.accept_friend_request(uuid),
  public.remove_friend(uuid),
  public.get_global_leaderboard(text),
  public.export_my_data()
to authenticated;
