-- v1.5.1: stored settings hold only explicit choices (every SQL reader still
-- applies the defaults), madhab backfill, create_challenge clock, block_user.
\set ON_ERROR_STOP 1
\set QUIET 1
begin;
\ir _helpers.sql

select tests.set_clock('2026-11-27 08:00:00+00');  -- Friday 27 Nov, 13:30 India
select tests.new_user('z@test.dev', 'Zaid', 'Asia/Kolkata') as z \gset
select tests.new_user('w@test.dev', 'Wafa', 'Asia/Kolkata') as w \gset
select tests.new_user('x@test.dev', 'Xena', 'Asia/Kolkata') as x \gset
insert into friendships (requester, addressee) values (:'z', :'w');

-- -----------------------------------------------------------------------------
-- 1. New profiles store '{}' and every reader falls back to the defaults
-- -----------------------------------------------------------------------------
select tests.eq((select settings from profiles where id = :'w'), '{}'::jsonb, 'new profile stores no defaults');
update profiles set username = 'wafa_w' where id = :'w';          -- username, but showOnGlobal not stored
update profiles set username = 'zaid_z' where id = :'z';
update profiles set settings = '{}'::jsonb where id in (:'z', :'w');

-- W logs something this week and every day last week (Fajr never) so the
-- leaderboard, global activity and the weekly report have data.
insert into public.prayer_logs (user_id, log_date, prayer, status, eligible, points)
select :'w', d::date, 'dhuhr', 'jamaat', true, 10
from generate_series(date '2026-11-16', date '2026-11-27', interval '1 day') d;
insert into public.quran_logs (user_id, log_date, pages) values (:'w', '2026-11-27', 5);

select tests.login(:'z');
set local role authenticated;
-- get_me / user_json
select tests.eq((get_me() -> 'settings' ->> 'madhab'), 'hanafi', 'get_me: madhab defaults to hanafi');
select tests.eq((get_me() -> 'settings' ->> 'shareStats')::boolean, true, 'get_me: shareStats default');
select tests.eq((get_me() -> 'settings' ->> 'showOnGlobal')::boolean, false, 'get_me: showOnGlobal default');
-- get_leaderboard: shareStats defaults to true -> friend W is listed
select tests.eq((select count(*) from get_leaderboard('week'))::int, 2, 'get_leaderboard: friend with {} settings shares stats');
-- friend_heatmap / friend_quran_streak: shareHeatmap / shareQuran default false
select tests.ok(friend_heatmap(:'w') is null, 'friend_heatmap: hidden by default');
select tests.ok(friend_quran_streak(:'w') is null, 'friend_quran_streak: hidden by default');
-- get_global_leaderboard: showOnGlobal defaults to false
select tests.eq(jsonb_array_length(get_global_leaderboard('week') -> 'rows'), 0, 'get_global_leaderboard: not listed by default');
select tests.eq((get_global_leaderboard('week') -> 'me' ->> 'optedIn')::boolean, false, 'get_global_leaderboard: me not opted in');
-- send_friend_request_to_user: target with {} settings is not on the board
select tests.throws(format('select send_friend_request_to_user(%L)', :'w'), 'not on the global leaderboard',
                    'send_friend_request_to_user: {} target is not on the board');
-- export_my_data: prayer location label falls back to the default city
select tests.eq((export_my_data() -> 'prayerLocation' ->> 'label'), 'Mumbai', 'export_my_data: default location label');
reset role;

-- weekly_report: smartFix defaults to true (W missed Fajr all of last week)
select tests.login(:'w');
set local role authenticated;
select tests.ok((weekly_report(0) -> 'smartFix') is not null and (weekly_report(0) -> 'smartFix') <> 'null'::jsonb,
                'weekly_report: smart fix on by default');

-- update_settings stores only the patch, but still returns merged settings
select tests.eq((update_settings('{"shareQuran": true}') -> 'settings' ->> 'showHadith')::boolean, true,
                'update_settings still returns defaults merged in');
reset role;
select tests.eq((select settings from profiles where id = :'w'), '{"shareQuran": true}'::jsonb,
                'update_settings stores only what was chosen');
select tests.login(:'z');
set local role authenticated;
select tests.ok(friend_quran_streak(:'w') is not null, 'explicit shareQuran true is honoured');
reset role;

-- -----------------------------------------------------------------------------
-- 2. madhab backfill: missing -> hanafi; explicit choice kept
-- -----------------------------------------------------------------------------
update profiles set settings = '{"asr": "standard"}'::jsonb where id = :'z';
update profiles set settings = '{"asr": "standard", "madhab": "shafi"}'::jsonb where id = :'x';
select app_private.backfill_default_madhab();
select tests.eq((select settings ->> 'madhab' from profiles where id = :'z'), 'hanafi', 'legacy profile without madhab -> hanafi');
select tests.eq((select settings ->> 'madhab' from profiles where id = :'x'), 'shafi', 'explicit shafi choice kept');
select tests.eq((select settings ->> 'asr' from profiles where id = :'z'), 'standard', 'legacy asr key left as it was');

-- -----------------------------------------------------------------------------
-- 3. create_challenge daily limit follows app_private.now()
-- -----------------------------------------------------------------------------
select tests.login(:'x');
set local role authenticated;
do $$
begin
  for i in 1..30 loop
    perform create_challenge('{"type":"personal","kind":"namaz","target":3}');
  end loop;
end $$;
select tests.throws($q$ select create_challenge('{"type":"personal","kind":"namaz","target":3}') $q$,
                    'Too many challenges', '31st challenge in a day is refused');
reset role;
select tests.set_clock('2026-11-28 09:00:00+00');
select tests.login(:'x');
set local role authenticated;
select tests.ok((create_challenge('{"type":"personal","kind":"namaz","target":3}') ->> 'id') is not null,
                'limit resets a day later on the app clock');
reset role;

-- -----------------------------------------------------------------------------
-- 4. block_user ends the friendship; unknown ids get the same answer
-- -----------------------------------------------------------------------------
select tests.login(:'z');
set local role authenticated;
select tests.ok((block_user(:'w') ->> 'ok')::boolean, 'Z blocks friend W');
select tests.eq((select count(*) from get_leaderboard('week'))::int, 1, 'W is no longer on Z''s friend leaderboard');
select tests.eq(block_user(gen_random_uuid()), jsonb_build_object('ok', true),
                'unknown id gets the same answer as a real block');
select tests.eq(jsonb_array_length(list_blocked()), 1, 'only the real block is stored');
reset role;
select tests.eq((select count(*) from friendships where :'z'::uuid in (requester, addressee))::int, 0,
                'friendship row removed by the block');

rollback;
