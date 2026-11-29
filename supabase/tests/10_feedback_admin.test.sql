-- v1.6.0: feedback (validation, 24h rate limit, privacy, export, cascade) and
-- the owner-only admin RPCs (forbidden for everyone else, aggregates only).
\set ON_ERROR_STOP 1
\set QUIET 1
begin;
\ir _helpers.sql

select tests.set_clock('2026-11-29 12:00:00+00');
select tests.new_user('fa@test.dev', 'Farah', 'Asia/Kolkata') as fa \gset
select tests.new_user('fb@test.dev', 'Faisal', 'Asia/Kolkata') as fb \gset
select tests.new_user('owner@test.dev', 'Owner', 'Asia/Kolkata') as own \gset
update profiles set username = 'farah_f' where id = :'fa';

-- -----------------------------------------------------------------------------
-- 1. Validation
-- -----------------------------------------------------------------------------
select tests.login(:'fa');
set local role authenticated;
select tests.throws($q$ select submit_feedback('bug', 'too short', '1.6.0', 'Android · Chrome') $q$,
                    'at least 10 characters', 'message under 10 characters rejected');
select tests.throws(format('select submit_feedback(%L, %L, %L, %L)', 'bug', repeat('x', 1001), '1.6.0', 'web'),
                    'at most 1000 characters', 'message over 1000 characters rejected');
select tests.throws($q$ select submit_feedback('praise', 'This is long enough', '1.6.0', 'web') $q$,
                    'Category must be', 'unknown category rejected');
select tests.throws($q$ select submit_feedback(null, 'This is long enough', '1.6.0', 'web') $q$,
                    'Category must be', 'null category rejected');
select tests.throws($q$ select submit_feedback('bug', 'This is long enough', '1.6.0; drop table x', 'web') $q$,
                    'Invalid app version', 'malformed app version rejected');
select tests.throws(format('select submit_feedback(%L, %L, %L, %L)', 'bug', 'This is long enough', '1.6.0', repeat('d', 201)),
                    'at most 200 characters', 'device over 200 characters rejected');
-- whitespace and control characters do not count towards the minimum
select tests.throws(format('select submit_feedback(%L, %L, %L, %L)', 'bug', E'   \u0007\u0007\u0007   abc   ', '1.6.0', 'web'),
                    'at least 10 characters', 'control characters and padding are stripped before the length check');
select tests.throws($q$ insert into feedback (user_id, category, message) values (auth.uid(), 'bug', 'direct insert attempt') $q$,
                    'permission denied', 'direct insert denied');

-- valid submission: control characters stripped, newline kept
select submit_feedback('Bug', E'  The heatmap\u0007 is wrong\r\non Fridays  ', '1.6.0', E'Android\u0001 · Chrome 131') as fid \gset
reset role;
select tests.eq((select message from feedback where id = :'fid'::uuid), E'The heatmap is wrong\non Fridays',
                'control characters removed, CRLF -> LF, trimmed');
select tests.eq((select category from feedback where id = :'fid'::uuid), 'bug', 'category normalised to lower case');
select tests.eq((select status from feedback where id = :'fid'::uuid), 'new', 'status starts as new');
select tests.eq((select created_at from feedback where id = :'fid'::uuid), '2026-11-29 12:00:00+00'::timestamptz,
                'created_at uses the app clock');
select tests.ok((select emailed_at from feedback where id = :'fid'::uuid) is null, 'not emailed yet');

-- -----------------------------------------------------------------------------
-- 2. Rate limit: one per rolling 24h
-- -----------------------------------------------------------------------------
select tests.login(:'fa');
set local role authenticated;
select tests.throws($q$ select submit_feedback('other', 'A second message today', '1.6.0', 'web') $q$,
                    'rate_limited', 'second feedback within 24h is refused');
select tests.eq(my_feedback_cooldown(), '2026-11-30 12:00:00+00'::timestamptz, 'cooldown says when the next one is allowed');
reset role;

select tests.set_clock('2026-11-30 11:59:00+00');
select tests.login(:'fa');
set local role authenticated;
select tests.throws($q$ select submit_feedback('other', 'Still within the window', '1.6.0', 'web') $q$,
                    'rate_limited', 'still refused one minute before 24h');
reset role;

select tests.set_clock('2026-11-30 12:00:00+00');
select tests.login(:'fa');
set local role authenticated;
select tests.ok(submit_feedback('suggestion', 'Exactly 24 hours later now', '1.6.0', 'web') is not null,
                'allowed again after 24 hours');
select tests.ok(my_feedback_cooldown() is not null, 'new cooldown started');
reset role;

-- another user is not affected by Farah's limit
select tests.login(:'fb');
set local role authenticated;
select tests.ok(my_feedback_cooldown() is null, 'no cooldown for someone who never sent feedback');
select submit_feedback('other', 'Faisal has an idea to share', null, null) as fbid \gset

-- -----------------------------------------------------------------------------
-- 3. Privacy: nobody reads someone else's feedback
-- -----------------------------------------------------------------------------
select tests.eq((select count(*) from feedback)::int, 1, 'Faisal sees only his own feedback row');
select tests.eq((select count(*) from feedback where user_id = :'fa')::int, 0, 'Farah''s rows are invisible to Faisal');
select tests.throws($q$ update feedback set status = 'resolved' $q$, 'permission denied', 'direct update denied');
select tests.throws($q$ select * from app_private.admins $q$, 'permission denied', 'admins table not readable');

-- -----------------------------------------------------------------------------
-- 4. Admin RPCs are forbidden for non-admins
-- -----------------------------------------------------------------------------
select tests.eq(am_i_admin(), false, 'am_i_admin false for a normal user');
select tests.throws($q$ select admin_stats(7) $q$, 'forbidden', 'admin_stats forbidden');
select tests.throws($q$ select admin_list_feedback() $q$, 'forbidden', 'admin_list_feedback forbidden');
select tests.throws(format('select admin_set_feedback_status(%L, %L)', :'fid', 'resolved'), 'forbidden',
                    'admin_set_feedback_status forbidden');
select tests.throws($q$ select app_private.is_admin(auth.uid()) $q$, 'permission denied', 'is_admin helper not callable');
reset role;

-- -----------------------------------------------------------------------------
-- 5. Admin
-- -----------------------------------------------------------------------------
insert into app_private.admins (user_id) values (:'own');
insert into public.prayer_logs (user_id, log_date, prayer, status, eligible, points)
values (:'fa', '2026-11-30', 'fajr', 'jamaat', true, 10), (:'fb', '2026-11-29', 'dhuhr', 'alone', true, 4);
-- count users as the table owner: as an authenticated user RLS shows only your own profile
select count(*)::int as user_total from profiles \gset
-- seed demo logs use the real current_date, so count the expected value instead of hard-coding it
select count(*)::int as logs_today from prayer_logs where log_date = '2026-11-30' and status is not null \gset

select tests.login(:'own');
set local role authenticated;
select tests.eq(am_i_admin(), true, 'am_i_admin true for an admin');
select admin_stats(7) as st \gset
select tests.eq((:'st'::jsonb -> 'totals' ->> 'users')::int, :'user_total'::int, 'stats: user total');
select tests.ok(:'user_total'::int >= 3, 'stats: includes the three test users (seed users may exist too)');
select tests.eq((:'st'::jsonb -> 'totals' ->> 'feedbackTotal')::int, 3, 'stats: feedback total');
select tests.eq((:'st'::jsonb -> 'totals' ->> 'feedbackNew')::int, 3, 'stats: feedback new');
select tests.eq(jsonb_array_length(:'st'::jsonb -> 'series'), 7, 'stats: one entry per day');
select tests.eq((:'st'::jsonb -> 'series' -> 6 ->> 'date'), '2026-11-30', 'stats: last entry is today (UTC)');
select tests.eq((:'st'::jsonb -> 'series' -> 6 ->> 'prayerLogs')::int, :'logs_today'::int, 'stats: prayer logs per day');
select tests.ok(:'st'::text not like '%@test.dev%', 'stats contain no email');
select tests.ok(:'st'::text not like '%farah_f%' and :'st'::text not like '%Farah%', 'stats contain no usernames or names');
select tests.ok(:'st'::text !~ '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', 'stats contain no ids');
select tests.throws($q$ select admin_stats(0) $q$, 'between 1 and 90', 'stats days lower bound');
select tests.throws($q$ select admin_stats(91) $q$, 'between 1 and 90', 'stats days upper bound');

select admin_list_feedback() as lst \gset
select tests.eq(jsonb_array_length(:'lst'::jsonb), 3, 'list: all feedback');
select tests.ok(:'lst'::text not like '%@test.dev%', 'list never contains an email');
select tests.eq((select count(*) from jsonb_array_elements(:'lst'::jsonb) e where e ->> 'username' = 'farah_f')::int, 2,
                'list shows the sender username when set');
select tests.eq((select count(*) from jsonb_array_elements(:'lst'::jsonb) e where e -> 'username' = 'null'::jsonb)::int, 1,
                'list shows null username when not set');
select tests.ok(not exists (select 1 from jsonb_array_elements(:'lst'::jsonb) e where e ? 'userId' or e ? 'user_id' or e ? 'email'),
                'list rows carry no user id or email field');

select tests.ok((admin_set_feedback_status(:'fid'::uuid, 'reviewed') ->> 'ok')::boolean, 'mark reviewed');
select tests.eq(jsonb_array_length(admin_list_feedback('reviewed')), 1, 'filter by status');
select tests.eq(jsonb_array_length(admin_list_feedback('new', 1, 0)), 1, 'limit');
select tests.eq(jsonb_array_length(admin_list_feedback('new', 1, 1)), 1, 'offset');
select tests.throws($q$ select admin_list_feedback('spam') $q$, 'Unknown status', 'unknown filter rejected');
select tests.throws($q$ select admin_list_feedback(null, 500, 0) $q$, 'between 1 and 100', 'limit bounded');
select tests.throws(format('select admin_set_feedback_status(%L, %L)', :'fid', 'deleted'), 'Unknown status', 'unknown status rejected');
select tests.throws(format('select admin_set_feedback_status(%L, %L)', gen_random_uuid(), 'resolved'), 'not found',
                    'unknown feedback id');
-- the admin still cannot read feedback rows directly
select tests.eq((select count(*) from feedback)::int, 0, 'admin has no direct table access to others'' feedback');
reset role;

-- -----------------------------------------------------------------------------
-- 6. Export and delete cascade
-- -----------------------------------------------------------------------------
select tests.login(:'fa');
set local role authenticated;
select export_my_data() as ex \gset
select tests.eq(jsonb_array_length(:'ex'::jsonb -> 'feedback'), 2, 'export includes own feedback');
select tests.eq((:'ex'::jsonb -> 'feedback' -> 0 ->> 'status'), 'reviewed', 'export shows the status');
select tests.ok((:'ex'::jsonb -> 'feedback')::text not like '%Faisal%', 'export has only own feedback');
select delete_my_account('DELETE');
reset role;
select tests.eq((select count(*) from feedback where user_id = :'fa')::int, 0, 'feedback deleted with the account');
select tests.eq((select count(*) from feedback)::int, 1, 'other users'' feedback untouched');

-- deleting the admin account removes the admin row
select tests.login(:'own');
set local role authenticated;
select delete_my_account('DELETE');
reset role;
select tests.eq((select count(*) from app_private.admins)::int, 0, 'admin row cascades with the account');

-- anon gets nothing
select tests.login(null);
set local role anon;
select tests.throws($q$ select submit_feedback('bug', 'anonymous feedback text', '1', 'x') $q$, 'permission denied',
                    'anon cannot submit feedback');
select tests.throws($q$ select am_i_admin() $q$, 'permission denied', 'anon cannot call am_i_admin');
reset role;

rollback;
