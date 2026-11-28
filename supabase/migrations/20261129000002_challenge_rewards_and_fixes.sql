-- =============================================================================
-- Migration: 20261129000002_challenge_rewards_and_fixes.sql  (v1.5.1)
--
-- 1. Earned challenge rewards survive other people's actions.
--    * challenge_rewards no longer cascades from challenges: a reward row is
--      owned only by the member who earned it (user_id still cascades, so
--      deleting your OWN account still removes your own rewards).
--    * challenge_rewards.title keeps the challenge name for the export.
--    * When an owner leaves a friend challenge, or deletes their account,
--      ownership passes to the earliest-joined accepted member. Only a
--      challenge nobody else accepted (or a personal one) is deleted.
-- 2. create_challenge: the daily limit (and the new row's created_at) use
--    app_private.now().
-- 3. block_user: also ends an existing friendship; an unknown id returns the
--    same { ok: true } as a real block (no "profile exists" signal).
--
-- Functions recreated from their latest definitions:
--   check_challenges, create_challenge, leave_challenge, delete_my_account
--     (20261111000002_functions.sql)
--   block_user (20261113000001_global_leaderboard.sql)
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Rewards decoupled from the challenge row
-- -----------------------------------------------------------------------------
alter table public.challenge_rewards
  drop constraint if exists challenge_rewards_challenge_id_fkey;

alter table public.challenge_rewards
  add column if not exists title text check (title is null or char_length(title) between 1 and 80);

update public.challenge_rewards r
   set title = c.title
  from public.challenges c
 where c.id = r.challenge_id and r.title is null;

-- Grant friend-challenge rewards once, to every accepted member.
create or replace function app_private.check_challenges(p_user uuid)
returns void
language plpgsql
as $$
declare c public.challenges;
begin
  for c in
    select ch.* from public.challenges ch
    where ch.type = 'friend' and not ch.reward_granted
      and (ch.owner_id = p_user or exists (
            select 1 from public.challenge_members cm
            where cm.challenge_id = ch.id and cm.user_id = p_user and cm.status = 'accepted'))
    for update of ch skip locked
  loop
    if app_private.challenge_progress(c) >= c.target then
      insert into public.challenge_rewards (challenge_id, user_id, points, granted_on, title)
      select c.id, m.user_id, c.reward, app_private.user_today(m.user_id), c.title
      from (select user_id from public.challenge_members
            where challenge_id = c.id and status = 'accepted'
            union select c.owner_id) m
      on conflict do nothing;
      update public.challenges set reward_granted = true where id = c.id;
    end if;
  end loop;
end;
$$;

-- -----------------------------------------------------------------------------
-- 2. Owner hand-over
--    For each challenge p_user owns (or only p_challenge when given):
--      friend challenge with another ACCEPTED member -> that member (earliest
--        to join) becomes owner and p_user's membership row is removed;
--      otherwise (personal, or nobody else accepted) -> the challenge is
--        deleted, together with any pending invitations.
-- -----------------------------------------------------------------------------
create or replace function app_private.hand_over_challenges(p_user uuid, p_challenge uuid default null)
returns void
language plpgsql
as $$
declare
  c      record;
  v_next uuid;
begin
  for c in
    select id, type from public.challenges
     where owner_id = p_user and (p_challenge is null or id = p_challenge)
     for update
  loop
    v_next := null;
    if c.type = 'friend' then
      select m.user_id into v_next
        from public.challenge_members m
       where m.challenge_id = c.id and m.status = 'accepted' and m.user_id <> p_user
       order by m.created_at, m.user_id
       limit 1;
    end if;

    if v_next is null then
      delete from public.challenges where id = c.id;
    else
      update public.challenges set owner_id = v_next where id = c.id;
      delete from public.challenge_members where challenge_id = c.id and user_id = p_user;
    end if;
  end loop;
end;
$$;

-- -----------------------------------------------------------------------------
-- 3. leave_challenge: an owner hands over instead of deleting for everyone
-- -----------------------------------------------------------------------------
create or replace function public.leave_challenge(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare v_uid uuid := app_private.require_uid();
begin
  if exists (select 1 from public.challenges where id = p_id and owner_id = v_uid) then
    perform app_private.hand_over_challenges(v_uid, p_id);
  else
    delete from public.challenge_members where challenge_id = p_id and user_id = v_uid;
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

-- -----------------------------------------------------------------------------
-- 4. delete_my_account: hand over owned challenges first, so other members
--    keep the challenge (their rewards are already independent of it).
--    Global requests addressed to me cascade through target_user_id.
-- -----------------------------------------------------------------------------
create or replace function public.delete_my_account(p_confirm text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid  uuid := app_private.require_uid();
  v_mine text;
begin
  if p_confirm is distinct from 'DELETE' then
    raise exception 'Type DELETE to confirm' using errcode = '22023';
  end if;
  select lower(email) into v_mine from auth.users where id = v_uid;
  perform app_private.hand_over_challenges(v_uid, null);
  delete from public.friend_requests where email = v_mine;  -- typed-email requests TO me
  delete from auth.users where id = v_uid;                  -- cascades to profile and every log
  return jsonb_build_object('ok', true);
end;
$$;

-- -----------------------------------------------------------------------------
-- 5. create_challenge: daily limit uses app_private.now()
-- -----------------------------------------------------------------------------
create or replace function public.create_challenge(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid     uuid := app_private.require_uid();
  v_type    text := payload ->> 'type';
  v_kind    text;
  v_tpl     text;
  v_prayer  text;
  v_slot    text;
  v_pages   int;
  v_target  int;
  v_reward  int := 0;
  v_days    int[];
  v_title   text;
  c         public.challenges;
  v_inv     uuid;
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'Invalid challenge' using errcode = '22023';
  end if;
  if (select count(*) from public.challenges
       where owner_id = v_uid and created_at > app_private.now() - interval '1 day') >= 30 then
    raise exception 'Too many challenges created today' using errcode = '22023';
  end if;

  if v_type = 'friend' then
    -- Friend challenges come only from fixed templates; the server sets the
    -- reward so it cannot be inflated by the client.
    v_tpl := payload ->> 'template';
    case v_tpl
      when 'fajr7'   then v_kind := 'jamaat'; v_prayer := 'fajr';  v_target := 7; v_reward := 50; v_title := '7 days of Fajr in Jamaat';
      when 'jumuah'  then v_kind := 'jamaat'; v_prayer := 'dhuhr'; v_target := 1; v_reward := 20; v_title := 'Jumuah together'; v_days := array[5];
      when 'azkar7'  then v_kind := 'zikr';   v_slot := 'both';    v_target := 7; v_reward := 30; v_title := 'Azkar week';
      when 'weekend' then v_kind := 'namaz';                       v_target := 2; v_reward := 30; v_title := 'No-miss weekend'; v_days := array[6,7];
      else raise exception 'Unknown challenge template' using errcode = '22023';
    end case;
    if app_private.has_open_template(v_uid, v_tpl) then
      raise exception 'You already have an active "%" challenge', v_title using errcode = '22023';
    end if;

  elsif v_type = 'personal' then
    v_kind := payload ->> 'kind';
    if v_kind not in ('namaz','jamaat','zikr','quran') then
      raise exception 'Unknown challenge kind' using errcode = '22023';
    end if;
    begin
      v_target := (payload ->> 'target')::int;
      v_pages  := nullif(payload ->> 'pages', '')::int;
    exception when others then
      raise exception 'Target and pages must be whole numbers' using errcode = '22023';
    end;
    if v_target is null or v_target not between 1 and 365 then
      raise exception 'Days must be between 1 and 365' using errcode = '22023';
    end if;
    v_prayer := nullif(payload ->> 'prayer', 'all');
    if v_kind = 'jamaat' and v_prayer is not null and v_prayer not in ('fajr','dhuhr','asr','maghrib','isha') then
      raise exception 'Unknown prayer' using errcode = '22023';
    end if;
    if v_kind <> 'jamaat' then v_prayer := null; end if;
    if v_kind = 'zikr' then
      v_slot := coalesce(payload ->> 'slot', 'both');
      if v_slot not in ('morning','evening','both') then
        raise exception 'Unknown azkar slot' using errcode = '22023';
      end if;
    end if;
    if v_kind = 'quran' then
      if v_pages is null or v_pages not between 1 and 604 then
        raise exception 'Pages per day must be between 1 and 604' using errcode = '22023';
      end if;
    else
      v_pages := null;
    end if;
    v_title := btrim(coalesce(payload ->> 'title', ''));
    if v_title = '' then
      v_title := case v_kind
        when 'namaz'  then 'All 5 prayers for ' || v_target || ' days'
        when 'jamaat' then coalesce(initcap(v_prayer), 'All prayers') || ' in Jamaat, ' || v_target || ' days'
        when 'zikr'   then case v_slot when 'both' then 'Both azkar' else initcap(v_slot) || ' azkar' end || ', ' || v_target || ' days'
        else v_pages || ' pages a day for ' || v_target || ' days' end;
    end if;
    v_title := left(v_title, 80);
  else
    raise exception 'Unknown challenge type' using errcode = '22023';
  end if;

  -- created_at from the same clock as the daily limit above
  insert into public.challenges (owner_id, type, kind, template, prayer, slot, pages, weekdays,
                                 target, title, reward, starts_on, created_at)
  values (v_uid, v_type, v_kind, v_tpl, v_prayer, v_slot, v_pages, v_days,
          v_target, v_title, v_reward, app_private.user_today(v_uid), app_private.now())
  returning * into c;

  insert into public.challenge_members (challenge_id, user_id, status) values (c.id, v_uid, 'accepted');

  if v_type = 'friend' and jsonb_typeof(payload -> 'invites') = 'array' then
    for v_inv in
      select distinct (x #>> '{}')::uuid from jsonb_array_elements(payload -> 'invites') x
      where (x #>> '{}') ~* '^[0-9a-f-]{36}$'
    loop
      if app_private.are_friends(v_uid, v_inv) then  -- only accepted friends
        insert into public.challenge_members (challenge_id, user_id, status)
        values (c.id, v_inv, 'invited') on conflict do nothing;
      end if;
    end loop;
  end if;

  return app_private.challenge_json(c, v_uid);
end;
$$;

-- -----------------------------------------------------------------------------
-- 6. block_user: ends friendship + pending requests; unknown id -> same ok
-- -----------------------------------------------------------------------------
create or replace function public.block_user(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := app_private.require_uid();
begin
  if p_user_id is null or p_user_id = v_uid then
    raise exception 'Invalid user to block' using errcode = '22023';
  end if;

  -- Unknown id: answer exactly like a successful block (no existence signal)
  if not exists (select 1 from public.profiles where id = p_user_id) then
    return jsonb_build_object('ok', true);
  end if;

  insert into public.friend_blocks (blocker, blocked)
  values (v_uid, p_user_id)
  on conflict (blocker, blocked) do nothing;

  delete from public.friendships
   where least(requester, addressee) = least(v_uid, p_user_id)
     and greatest(requester, addressee) = greatest(v_uid, p_user_id);

  perform app_private.delete_requests_between(v_uid, p_user_id);

  return jsonb_build_object('ok', true);
end;
$$;

-- -----------------------------------------------------------------------------
-- 7. Privileges
-- -----------------------------------------------------------------------------
revoke execute on function app_private.check_challenges(uuid),
  app_private.hand_over_challenges(uuid, uuid)
  from public, anon, authenticated;

revoke execute on function
  public.leave_challenge(uuid),
  public.delete_my_account(text),
  public.create_challenge(jsonb),
  public.block_user(uuid)
from public, anon;

grant execute on function
  public.leave_challenge(uuid),
  public.delete_my_account(text),
  public.create_challenge(jsonb),
  public.block_user(uuid)
to authenticated;
