-- v1.5.1: earned challenge rewards survive when the owner leaves, when the
-- owner deletes their account, and when any other member deletes theirs.
-- Ownership passes to another accepted member instead of deleting the
-- challenge for everyone.
\set ON_ERROR_STOP 1
\set QUIET 1
begin;
\ir _helpers.sql

select tests.set_clock('2026-11-27 08:00:00+00');  -- Friday 27 Nov, 13:30 India
select tests.new_user('a@test.dev', 'Ayaan', 'Asia/Kolkata') as a \gset
select tests.new_user('b@test.dev', 'Bilal', 'Asia/Kolkata') as b \gset
select tests.new_user('c@test.dev', 'Chand', 'Asia/Kolkata') as c \gset
select tests.new_user('d@test.dev', 'Dua',   'Asia/Kolkata') as d \gset
select tests.new_user('e@test.dev', 'Esa',   'Asia/Kolkata') as e \gset
select tests.new_user('p@test.dev', 'Parveen', 'Asia/Kolkata') as p \gset
insert into friendships (requester, addressee) values (:'a', :'b'), (:'a', :'c'), (:'d', :'e');

-- -----------------------------------------------------------------------------
-- 1. Group A + B + C completes "Jumuah together" (+20 each)
-- -----------------------------------------------------------------------------
-- Everyone joins BEFORE anyone logs: set_prayer runs check_challenges, so a
-- log by the accepted members alone would already complete the challenge.
select tests.login(:'a');
set local role authenticated;
select (create_challenge(jsonb_build_object('type', 'friend', 'template', 'jumuah',
                                            'invites', jsonb_build_array(:'b', :'c'))) ->> 'id') as ch1 \gset
reset role;

select tests.login(:'b');
set local role authenticated;
select respond_challenge(:'ch1'::uuid, true);
reset role;

select tests.login(:'c');
set local role authenticated;
select respond_challenge(:'ch1'::uuid, true);
reset role;

select tests.login(:'a');
set local role authenticated;
select set_prayer('2026-11-27', 'dhuhr', 'jamaat');
reset role;

select tests.login(:'b');
set local role authenticated;
select set_prayer('2026-11-27', 'dhuhr', 'jamaat');
select tests.eq((list_challenges('friend') -> 0 ->> 'rewardGranted')::boolean, false, 'not complete until C prays too');
reset role;

select tests.login(:'c');
set local role authenticated;
select set_prayer('2026-11-27', 'dhuhr', 'jamaat');
select tests.eq((list_challenges('friend') -> 0 ->> 'rewardGranted')::boolean, true, 'jumuah challenge completed');
reset role;

select tests.eq((select count(*) from challenge_rewards where challenge_id = :'ch1'::uuid)::int, 3, 'all three members rewarded');
select tests.eq((select count(*) from challenge_rewards where challenge_id = :'ch1'::uuid and title = 'Jumuah together')::int, 3,
                'reward rows keep the challenge title');

-- -----------------------------------------------------------------------------
-- 2. Owner A leaves the completed challenge -> ownership passes on
-- -----------------------------------------------------------------------------
select tests.login(:'a');
set local role authenticated;
select tests.ok((leave_challenge(:'ch1'::uuid) ->> 'ok')::boolean, 'owner leaves');
select tests.eq(jsonb_array_length(list_challenges('friend')), 0, 'A no longer sees the challenge');
select tests.eq((select points from get_leaderboard('week') where is_me), 30, 'A keeps 10 (Dhuhr) + 20 (reward)');
reset role;

select tests.eq((select count(*) from challenges where id = :'ch1'::uuid)::int, 1, 'challenge survives the owner leaving');
select tests.ok((select owner_id from challenges where id = :'ch1'::uuid) in (:'b'::uuid, :'c'::uuid),
                'ownership passed to an accepted member');
select tests.eq((select count(*) from challenge_members where challenge_id = :'ch1'::uuid and user_id = :'a')::int, 0,
                'old owner membership removed');
select tests.eq((select count(*) from challenge_rewards where challenge_id = :'ch1'::uuid)::int, 3,
                'all earned rewards intact after the owner left');

-- -----------------------------------------------------------------------------
-- 3. Member B deletes their account -> C's and A's rewards are untouched
-- -----------------------------------------------------------------------------
select tests.login(:'b');
set local role authenticated;
select delete_my_account('DELETE');
reset role;

select tests.eq((select owner_id from challenges where id = :'ch1'::uuid), :'c'::uuid, 'C is the owner now');
select tests.eq((select count(*) from challenge_rewards where challenge_id = :'ch1'::uuid)::int, 2,
                'only B''s own reward went with B''s account');
select tests.eq((select count(*) from challenge_rewards where user_id in (:'a', :'c'))::int, 2,
                'A and C keep their rewards');

-- -----------------------------------------------------------------------------
-- 4. Last member C leaves -> challenge deleted, C's reward still counts
-- -----------------------------------------------------------------------------
select tests.login(:'c');
set local role authenticated;
select leave_challenge(:'ch1'::uuid);
select tests.eq((select points from get_leaderboard('week') where is_me), 30,
                'reward still counts after the challenge itself is gone');
reset role;
select tests.eq((select count(*) from challenges where id = :'ch1'::uuid)::int, 0,
                'challenge with no other accepted member is deleted');
select tests.eq((select count(*) from challenge_rewards where challenge_id = :'ch1'::uuid)::int, 2,
                'rewards no longer cascade from the challenge');

-- -----------------------------------------------------------------------------
-- 5. Owner D deletes their account -> E keeps the challenge and the reward
-- -----------------------------------------------------------------------------
select tests.login(:'d');
set local role authenticated;
select (create_challenge(jsonb_build_object('type', 'friend', 'template', 'jumuah',
                                            'invites', jsonb_build_array(:'e'))) ->> 'id') as ch2 \gset
reset role;

select tests.login(:'e');
set local role authenticated;
select respond_challenge(:'ch2'::uuid, true);
reset role;

select tests.login(:'d');
set local role authenticated;
select set_prayer('2026-11-27', 'dhuhr', 'jamaat');
reset role;

select tests.login(:'e');
set local role authenticated;
select set_prayer('2026-11-27', 'dhuhr', 'jamaat');
select tests.eq((list_challenges('friend') -> 0 ->> 'rewardGranted')::boolean, true, 'D + E completed jumuah');
reset role;

select tests.login(:'d');
set local role authenticated;
select delete_my_account('DELETE');
reset role;

select tests.eq((select owner_id from challenges where id = :'ch2'::uuid), :'e'::uuid, 'E owns the challenge after D deleted');
select tests.login(:'e');
set local role authenticated;
select tests.eq((list_challenges('friend') -> 0 ->> 'isOwner')::boolean, true, 'E sees themself as owner');
select tests.eq(jsonb_array_length(list_challenges('friend') -> 0 -> 'members'), 1, 'only E is listed as member');
select tests.eq((select points from get_leaderboard('week') where is_me), 30, 'E keeps 10 + 20');
select tests.eq((export_my_data() -> 'challengeRewards' -> 0 ->> 'title'), 'Jumuah together', 'export shows the reward title');
reset role;

-- -----------------------------------------------------------------------------
-- 6. Nothing to hand over: personal challenge, or nobody else accepted
-- -----------------------------------------------------------------------------
select tests.login(:'p');
set local role authenticated;
select (create_challenge('{"type":"personal","kind":"namaz","target":3}') ->> 'id') as pch \gset
select leave_challenge(:'pch'::uuid);
select tests.eq(jsonb_array_length(list_challenges('personal')), 0, 'leaving a personal challenge deletes it');
reset role;

select tests.login(:'c');
set local role authenticated;
select (create_challenge(jsonb_build_object('type', 'friend', 'template', 'azkar7',
                                            'invites', jsonb_build_array(:'a'))) ->> 'id') as ch3 \gset
select leave_challenge(:'ch3'::uuid);
reset role;
select tests.eq((select count(*) from challenges where id = :'ch3'::uuid)::int, 0,
                'challenge with only pending invites is deleted when the owner leaves');
select tests.eq((select count(*) from challenge_members where challenge_id = :'ch3'::uuid)::int, 0,
                'pending invitations removed with it');

rollback;
