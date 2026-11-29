-- v1.7.0: profiles created for Google (OAuth) sign-ups get a sensible name.
\set ON_ERROR_STOP 1
\set QUIET 1
begin;
\ir _helpers.sql

-- Google sends full_name (and usually name)
insert into auth.users (id, email, raw_user_meta_data)
values ('00000000-0000-4000-8000-000000000001', 'g1@test.dev',
        '{"full_name": "Maryam Siddiqui", "avatar_url": "https://example.com/a.png", "provider_id": "123"}');
select tests.eq((select name from profiles where id = '00000000-0000-4000-8000-000000000001'), 'Maryam Siddiqui',
                'name from full_name when name is missing');

insert into auth.users (id, email, raw_user_meta_data)
values ('00000000-0000-4000-8000-000000000002', 'g2@test.dev', '{"name": "Yusuf", "full_name": "Yusuf Khan"}');
select tests.eq((select name from profiles where id = '00000000-0000-4000-8000-000000000002'), 'Yusuf',
                'name wins over full_name');

-- nothing usable -> email prefix
insert into auth.users (id, email, raw_user_meta_data)
values ('00000000-0000-4000-8000-000000000003', 'zainab.k@test.dev', '{"full_name": "   "}');
select tests.eq((select name from profiles where id = '00000000-0000-4000-8000-000000000003'), 'zainab.k',
                'blank names fall back to the email prefix');

-- no metadata at all, no email -> Friend
insert into auth.users (id, email, raw_user_meta_data)
values ('00000000-0000-4000-8000-000000000004', null, null);
select tests.eq((select name from profiles where id = '00000000-0000-4000-8000-000000000004'), 'Friend',
                'no metadata and no email -> Friend');

-- control characters stripped, long names cut to 60, timezone default
insert into auth.users (id, email, raw_user_meta_data)
values ('00000000-0000-4000-8000-000000000005', 'g5@test.dev',
        jsonb_build_object('full_name', E'Ahmad\u0007 ' || repeat('a', 80)));
select tests.eq((select char_length(name) from profiles where id = '00000000-0000-4000-8000-000000000005')::int, 60,
                'name trimmed to 60 characters');
select tests.ok((select name from profiles where id = '00000000-0000-4000-8000-000000000005') !~ '[[:cntrl:]]',
                'control characters removed');
select tests.eq((select timezone from profiles where id = '00000000-0000-4000-8000-000000000005'), 'Asia/Kolkata',
                'OAuth sign-up without timezone gets the default');

-- email sign-up keeps working exactly as before
select tests.new_user('e1@test.dev', 'Email Person', 'Europe/London') as e1 \gset
select tests.eq((select name from profiles where id = :'e1'), 'Email Person', 'email sign-up name');
select tests.eq((select timezone from profiles where id = :'e1'), 'Europe/London', 'email sign-up timezone');

-- the trigger function is not callable by API roles
select tests.ok(not has_function_privilege('authenticated', 'app_private.handle_new_user()', 'execute'),
                'authenticated cannot execute the trigger function');
select tests.ok(not has_function_privilege('anon', 'app_private.handle_new_user()', 'execute'),
                'anon cannot execute the trigger function');

rollback;
