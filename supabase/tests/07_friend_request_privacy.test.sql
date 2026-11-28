-- v1.5.1: friend requests sent from the global leaderboard never store or
-- expose the target's email; both request kinds still work end to end.
\set ON_ERROR_STOP 1
\set QUIET 1
begin;
\ir _helpers.sql

select tests.set_clock('2026-11-29 12:00:00+00');
select tests.new_user('a@test.dev', 'Ayaan', 'Asia/Kolkata') as a \gset
select tests.new_user('b@test.dev', 'Bilal', 'Asia/Kolkata') as b \gset
select tests.new_user('c@test.dev', 'Chand', 'Asia/Kolkata') as c \gset
select tests.new_user('d@test.dev', 'Dua',   'Asia/Kolkata') as d \gset
select tests.new_user('e@test.dev', 'Esa',   'Asia/Kolkata') as e \gset

-- everyone has a username and is on the global leaderboard
update public.profiles
   set username = 'user_' || split_part((select email from auth.users u where u.id = profiles.id), '@', 1),
       settings = settings || '{"showOnGlobal": true}'::jsonb
 where id in (:'a', :'b', :'c', :'d', :'e');

-- -----------------------------------------------------------------------------
-- 1. Global request A -> B: nothing identifying is readable by the sender
-- -----------------------------------------------------------------------------
select tests.login(:'a');
set local role authenticated;
select tests.ok((send_friend_request_to_user(:'b') ->> 'ok')::boolean, 'A sends a global request to B');

select tests.throws($q$ select email from friend_requests $q$, 'permission denied',
                    'sender cannot select the email column');
select tests.throws($q$ select * from friend_requests $q$, 'permission denied',
                    'sender cannot select * from friend_requests');
select tests.throws($q$ select target_user_id from friend_requests $q$, 'permission denied',
                    'sender cannot select the target column');
select tests.throws($q$ select r.id from friend_requests r where r.email like '%@%' $q$, 'permission denied',
                    'sender cannot filter on the email column either');
select tests.eq((select count(*) from friend_requests)::int, 1, 'sender still sees own request via allowed columns');
select tests.eq((select via from friend_requests), 'global', 'via column stays readable');

select tests.ok(list_friend_requests()::text not like '%b@test.dev%', 'list_friend_requests has no target email');
select tests.ok(export_my_data()::text not like '%b@test.dev%', 'export_my_data has no target email');
select tests.ok(get_global_leaderboard('week')::text not like '%@test.dev%', 'global leaderboard has no email');
select tests.eq((list_friend_requests() -> 'outgoing' -> 0 ->> 'username'), 'user_b', 'outgoing shows target username');
select tests.eq((export_my_data() -> 'friendRequestsSent' -> 0 ->> 'username'), 'user_b', 'export shows target username');
reset role;

select tests.eq((select count(*) from friend_requests where email = 'b@test.dev')::int, 0, 'target email is not stored anywhere');
select tests.eq((select target_user_id from friend_requests where requester = :'a'), :'b'::uuid, 'target stored by user id');
select tests.throws(format('insert into friend_requests (requester, email, via) values (%L, %L, %L)', :'c', 'x@test.dev', 'global'),
                    'friend_requests_target_shape', 'a global row with an email is rejected by the constraint');

-- B sees and accepts
select tests.login(:'b');
set local role authenticated;
select tests.eq((list_friend_requests() -> 'incoming' -> 0 ->> 'name'), 'user_a', 'B sees incoming global request');
select tests.throws($q$ select email from friend_requests $q$, 'permission denied', 'target cannot select emails either');
select tests.ok((accept_friend_request((list_friend_requests() -> 'incoming' -> 0 ->> 'id')::uuid) ->> 'ok')::boolean,
                'B accepts the global request');
select tests.eq(jsonb_array_length(list_friend_requests() -> 'incoming'), 0, 'accepted request is gone');
reset role;
select tests.eq((select count(*) from friendships where least(requester, addressee) = least(:'a'::uuid, :'b'::uuid)
                 and greatest(requester, addressee) = greatest(:'a'::uuid, :'b'::uuid))::int, 1, 'A and B are friends');

-- -----------------------------------------------------------------------------
-- 2. Typed-email request C -> D still works and still shows C the address
-- -----------------------------------------------------------------------------
select tests.login(:'c');
set local role authenticated;
select send_friend_request('D@test.dev');
select tests.eq((list_friend_requests() -> 'outgoing' -> 0 ->> 'email'), 'd@test.dev', 'sender sees the email they typed');
select tests.eq((list_friend_requests() -> 'outgoing' -> 0 ->> 'via'), 'email', 'marked via email');
reset role;
select tests.login(:'d');
set local role authenticated;
select tests.eq((list_friend_requests() -> 'incoming' -> 0 ->> 'name'), 'Chand', 'D sees incoming email request');
select accept_friend_request((list_friend_requests() -> 'incoming' -> 0 ->> 'id')::uuid);
reset role;
select tests.eq((select count(*) from friendships where :'c'::uuid in (requester, addressee)
                 and :'d'::uuid in (requester, addressee))::int, 1, 'C and D are friends');

-- -----------------------------------------------------------------------------
-- 3. Mutual requests across kinds become a friendship
-- -----------------------------------------------------------------------------
-- Same kind back = instant friendship. Different kinds are NEVER matched
-- (that would reveal which username owns an email); the explicit accept
-- then clears both requests.

-- global A -> C, then C types A's email: no auto-accept, generic answer
select tests.login(:'a');
set local role authenticated;
select send_friend_request_to_user(:'c');
reset role;
select tests.login(:'c');
set local role authenticated;
select tests.eq((send_friend_request('a@test.dev') ->> 'message'), 'If that person has an account, they will get your request.',
                'typed email to a global requester gets the generic answer (no email/username link)');
select accept_friend_request((list_friend_requests() -> 'incoming' -> 0 ->> 'id')::uuid);
reset role;
select tests.eq((select count(*) from friendships where :'a'::uuid in (requester, addressee)
                 and :'c'::uuid in (requester, addressee))::int, 1, 'C accepted A''s global request');
select tests.eq((select count(*) from friend_requests where requester in (:'a', :'c'))::int, 0,
                'accepting cleared both kinds between A and C');

-- typed email E -> B, then B taps E on the global leaderboard: no auto-accept
select tests.login(:'e');
set local role authenticated;
select send_friend_request('b@test.dev');
reset role;
select tests.login(:'b');
set local role authenticated;
select tests.eq((send_friend_request_to_user(:'e') ->> 'message'), 'If that person has an account, they will get your request.',
                'global tap on an email requester gets the generic answer');
select accept_friend_request((list_friend_requests() -> 'incoming' -> 0 ->> 'id')::uuid);
reset role;
select tests.eq((select count(*) from friend_requests where requester in (:'b', :'e'))::int, 0,
                'accepting cleared both kinds between B and E');

-- global request answered with a global request = instant friendship (B, C not friends yet)
select tests.login(:'b');
set local role authenticated;
select send_friend_request_to_user(:'c');
reset role;
select tests.login(:'c');
set local role authenticated;
select tests.eq((send_friend_request_to_user(:'b') ->> 'message'), 'You are now friends.', 'global back to a global requester accepts');
reset role;
select tests.eq((select count(*) from friend_requests where requester in (:'b', :'c'))::int, 0,
                'no requests left between B and C');

-- -----------------------------------------------------------------------------
-- 4. Both kinds to the same person are stored independently
-- -----------------------------------------------------------------------------
select tests.login(:'d');
set local role authenticated;
select send_friend_request('e@test.dev');
select send_friend_request_to_user(:'e');
select tests.eq(jsonb_array_length(list_friend_requests() -> 'outgoing'), 2,
                'email + global are stored independently (no cross-kind matching)');
reset role;

-- -----------------------------------------------------------------------------
-- 5. Decline and cancel global requests; "requested" flag on the leaderboard
-- -----------------------------------------------------------------------------
insert into public.prayer_logs (user_id, log_date, prayer, status, eligible, points)
values (:'d', '2026-11-29', 'fajr', 'alone', true, 4), (:'e', '2026-11-29', 'fajr', 'alone', true, 4);

select tests.login(:'a');
set local role authenticated;
select send_friend_request_to_user(:'d');
select send_friend_request_to_user(:'e');
select tests.eq((select (r ->> 'requested')::boolean from jsonb_array_elements(get_global_leaderboard('week') -> 'rows') r
                 where r ->> 'username' = 'user_d'), true, 'leaderboard marks D as requested');
-- A cancels the request to E
select remove_friend((select (r ->> 'id')::uuid from jsonb_array_elements(list_friend_requests() -> 'outgoing') r
                      where r ->> 'username' = 'user_e'));
select tests.eq(jsonb_array_length(list_friend_requests() -> 'outgoing'), 1, 'A cancelled the global request to E');
reset role;

select tests.login(:'d');
set local role authenticated;
select remove_friend((list_friend_requests() -> 'incoming' -> 0 ->> 'id')::uuid);
select tests.eq(jsonb_array_length(list_friend_requests() -> 'incoming'), 0, 'D declined the global request');
reset role;
select tests.eq((select count(*) from friendships where :'a'::uuid in (requester, addressee)
                 and :'d'::uuid in (requester, addressee))::int, 0, 'declining does not create a friendship');

-- -----------------------------------------------------------------------------
-- 6. Data fix: a legacy global row (target email stored) is converted
-- -----------------------------------------------------------------------------
alter table public.friend_requests drop constraint friend_requests_target_shape;
insert into public.friend_requests (requester, email, via) values (:'c', 'e@test.dev', 'global');
insert into public.friend_requests (requester, email, via) values (:'c', 'ghost@test.dev', 'global');
select app_private.backfill_global_request_targets();
select tests.eq((select target_user_id from friend_requests where requester = :'c' and via = 'global'), :'e'::uuid,
                'legacy row gets target_user_id from the email');
select tests.eq((select count(*) from friend_requests where via = 'global' and email is not null)::int, 0,
                'legacy emails cleared');
select tests.eq((select count(*) from friend_requests where requester = :'c' and via = 'global')::int, 1,
                'legacy row for an account that no longer exists is removed');
alter table public.friend_requests add constraint friend_requests_target_shape check (
  (via = 'global' and email is null and target_user_id is not null)
  or (via = 'email' and email is not null and target_user_id is null));
select tests.ok(true, 'all rows satisfy the shape constraint after the data fix');

-- -----------------------------------------------------------------------------
-- 7. Target deletes their account -> global requests to them disappear
-- -----------------------------------------------------------------------------
select tests.login(:'e');
set local role authenticated;
select delete_my_account('DELETE');
reset role;
select tests.eq((select count(*) from friend_requests where requester = :'c')::int, 0,
                'global request to a deleted account cascaded away');

-- anon still gets nothing
select tests.login(null);
set local role anon;
select tests.throws($q$ select id from friend_requests $q$, 'permission denied', 'anon cannot read friend_requests');
reset role;

rollback;
