-- v1.8.0: jamaat times setting (validation, merge, clear, export, privacy).
\set ON_ERROR_STOP 1
\set QUIET 1
begin;
\ir _helpers.sql

select tests.new_user('j1@test.dev', 'Jamal', 'Asia/Kolkata') as j1 \gset
select tests.new_user('j2@test.dev', 'Jameela', 'Asia/Kolkata') as j2 \gset
insert into friendships (requester, addressee) values (:'j1', :'j2');

select tests.login(:'j1');
set local role authenticated;

-- valid
select update_settings('{"jamaat": {"fajr": "05:45", "dhuhr": "13:30", "asr": null, "maghrib": "18:05", "isha": "20:15"}}') as r \gset
select tests.eq((:'r'::jsonb -> 'settings' -> 'jamaat' ->> 'fajr'), '05:45', 'fajr saved');
select tests.eq((:'r'::jsonb -> 'settings' -> 'jamaat' ->> 'isha'), '20:15', 'isha saved');
select tests.ok((:'r'::jsonb -> 'settings' -> 'jamaat' -> 'asr') = 'null'::jsonb, 'asr explicitly null');
select tests.eq((select settings -> 'jamaat' ->> 'dhuhr' from profiles where id = auth.uid()), '13:30', 'stored');

-- partial patch merges; null clears one prayer
select update_settings('{"jamaat": {"asr": "16:45"}}') as r2 \gset
select tests.eq((:'r2'::jsonb -> 'settings' -> 'jamaat' ->> 'asr'), '16:45', 'asr added');
select tests.eq((:'r2'::jsonb -> 'settings' -> 'jamaat' ->> 'fajr'), '05:45', 'other prayers kept on partial patch');
select update_settings('{"jamaat": {"fajr": null}}') as r3 \gset
select tests.ok((:'r3'::jsonb -> 'settings' -> 'jamaat' -> 'fajr') = 'null'::jsonb, 'null clears fajr');
select tests.eq((:'r3'::jsonb -> 'settings' -> 'jamaat' ->> 'maghrib'), '18:05', 'clearing one keeps the rest');
select tests.ok(update_settings('{"jamaat": {}}') is not null, 'empty object is a no-op');

-- invalid format
select tests.throws($q$ select update_settings('{"jamaat": {"fajr": "5:45"}}') $q$, 'HH:MM', 'single-digit hour rejected');
select tests.throws($q$ select update_settings('{"jamaat": {"fajr": "24:00"}}') $q$, 'HH:MM', 'hour 24 rejected');
select tests.throws($q$ select update_settings('{"jamaat": {"fajr": "05:60"}}') $q$, 'HH:MM', 'minute 60 rejected');
select tests.throws($q$ select update_settings('{"jamaat": {"fajr": "05:45 "}}') $q$, 'HH:MM', 'trailing space rejected');
select tests.throws($q$ select update_settings('{"jamaat": {"fajr": "5:45 pm"}}') $q$, 'HH:MM', '12h format rejected');
select tests.throws($q$ select update_settings('{"jamaat": {"fajr": 545}}') $q$, 'HH:MM', 'number rejected');
select tests.throws($q$ select update_settings('{"jamaat": {"fajr": "05:45<script>"}}') $q$, 'HH:MM', 'markup rejected');
-- unknown key / wrong shape
select tests.throws($q$ select update_settings('{"jamaat": {"jumuah": "13:15"}}') $q$, 'HH:MM', 'unknown prayer key rejected');
select tests.throws($q$ select update_settings('{"jamaat": ["05:45"]}') $q$, 'HH:MM', 'array rejected');
select tests.throws($q$ select update_settings('{"jamaat": "05:45"}') $q$, 'HH:MM', 'string rejected');
select tests.throws($q$ select update_settings('{"jamaat": null}') $q$, 'HH:MM', 'null object rejected');
-- a failed patch changes nothing
select tests.eq((select settings -> 'jamaat' ->> 'maghrib' from profiles where id = auth.uid()), '18:05',
                'rejected patches leave stored times unchanged');

-- every existing key still works next to jamaat
select tests.eq((update_settings('{"madhab": "shafi", "jamaat": {"isha": "20:30"}}') -> 'settings' ->> 'madhab'), 'shafi',
                'other settings still saved in the same patch');

-- export includes the times (settings exported as a whole)
select tests.eq((export_my_data() -> 'user' -> 'settings' -> 'jamaat' ->> 'isha'), '20:30', 'export includes jamaat times');
reset role;

-- a friend never sees them (no RPC returns another user's settings)
select tests.login(:'j2');
set local role authenticated;
select tests.ok(coalesce((select string_agg(t::text, ',') from get_leaderboard('week') t), '') not like '%20:30%',
                'friend leaderboard has no jamaat times');
select tests.ok((select settings from profiles where id = :'j1') is null, 'friend cannot read the profile row');
select tests.throws($q$ select app_private.valid_jamaat_patch('{}') $q$, 'permission denied', 'helper not callable');
reset role;

rollback;
