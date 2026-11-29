# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.8.0] - 2026-11-29

### Added
- **Jamaat times**: settings key `jamaat` = `{ fajr, dhuhr, asr, maghrib, isha }`, each `"HH:MM"` (24 h) or `null`. Migration `20261129000006_jamaat_times.sql` recreates `update_settings` from its latest definition (`20261129000003`) with a validated `jamaat` branch (`app_private.valid_jamaat_patch`: only those 5 keys, `^([01]\d|2[0-3]):[0-5]\d$` or null); a patch is merged into the stored object, `null` clears one prayer. Exported with the rest of the settings by `export_my_data`. Times page: "My masjid jamaat times" card (time input + Clear per prayer); jamaat shown under each prayer in today's grid and on the Today "Now" card.
- **Prayer status** `web/src/utils/prayerStatus.js` → `getPrayerStatus(now, times, config)` (pure; reusable by the v2.0 Android notification): `{ current: { id, name, start, end, jamaat }, minutesLeft, warning (0 < minutesLeft ≤ 15), next: { id, name, start, jamaat }, isForbiddenTime }`. Fajr ends at sunrise, Dhuhr at Asr, Asr at Maghrib, Maghrib at Isha, Isha at the next Fajr or Islamic midnight (`ishaEnd`); no current fard between sunrise and Dhuhr; the first 15 min after sunrise are flagged. Uses yesterday's and tomorrow's times for the night. `usePrayerStatus` hook and `PrayerStatusLine` component ("Dhuhr · 12:25 – 4:24 pm · 1h 10m left", red dot **and** "15 min left" text when warning; no sounds or notifications) on Today and Times.
- **Announcements**: optional `days` (whole number 1–365, default 14) per announcement (`announcementDays`); the 1.8.0 card uses 30.

### Migrations
- `20261129000006_jamaat_times.sql`

## [1.7.0] - 2026-11-29

### Added
- **Google sign-in** (shown only when `VITE_GOOGLE_AUTH_ENABLED === 'true'`): "Continue with Google" on Sign in and Sign up (`signInWithOAuth`, `redirectTo: <origin>/auth/callback`, via `api/auth.js`). New `/auth/callback` route (inside `PublicOnlyLayout`): the implicit-flow session is read from the URL by supabase-js, then the layout continues to Today; provider errors are shown as friendly text (never echoed) with a link back to sign in, plus a 10 s timeout.
- First Google sign-in adopts the device timezone once (OAuth sign-ups send none): `shouldAdoptDeviceTimeZone` in `utils/authConfig.js`, applied in `AuthContext.loadUser` only for a brand-new (< 10 min) non-email account.
- **Profile → Sign-in methods**: linked identities (`getUserIdentities`), "Connect Google" (`linkIdentity`, back to `/profile`), "Disconnect" (`unlinkIdentity`) only while more than one method remains.
- **Cloudflare Turnstile** (only when `VITE_TURNSTILE_SITE_KEY` is set): explicit-render widget on sign up, email sign in and forgot password; the token is passed as `captchaToken` to the Supabase auth calls and the widget is reset after every attempt (`components/ui/Turnstile.jsx`).
- Migration `20261129000005_oauth_profile.sql`: `app_private.handle_new_user` recreated from its latest definition: name from `name`, then `full_name`, then the email prefix, then "Friend"; control characters removed; 60-character limit kept.

### Security
- CSP: `script-src 'self' https://challenges.cloudflare.com`, `frame-src https://challenges.cloudflare.com` (tested). Captcha is not enabled in `supabase/config.toml` (local/CI keep working).
- Forgot password never says whether an address is a Google-only account (that would reveal who has an account); when Google is enabled, the same note is shown to everyone after submitting.

### Migrations
- `20261129000005_oauth_profile.sql`

## [1.6.0] - 2026-11-29

### Added
- `/developer` page (More → Developer): neutral "open source" intro with a link to the repository (new tab, `rel="noopener noreferrer"`) and a feedback form: Bug / Suggestion / Other chips, 10–1000 character textarea with a live counter (code points, like `char_length`), attached app version (`__APP_VERSION__`, validated) and a short device string (platform + browser name and major version only, ≤ 200 chars; `utils/feedback.js`). States: sending, sent, "one feedback every 24 hours, next: …" (also shown up front via `my_feedback_cooldown`), validation and generic errors.
- Migration `20261129000004_feedback_admin.sql`:
  - `public.feedback` (RLS: own rows only; no direct writes; `on delete cascade` from `auth.users`; `service_role` may select and update `emailed_at` only).
  - `app_private.admins` (no rows inserted; no grants), `app_private.is_admin`, `app_private.require_admin`, `app_private.clean_text`, `app_private.feedback_next_allowed`.
  - `submit_feedback(category, message, app_version, device)`: auth required, control characters stripped (newline kept, CRLF → LF), every field validated, 1 per user per rolling 24 h on `app_private.now()` (per-user advisory lock against parallel submits) → `rate_limited`.
  - `my_feedback_cooldown()`, `am_i_admin()`.
  - `admin_stats(p_days 1..90)` (aggregates only, UTC days), `admin_list_feedback(status, limit 1..100, offset)` (sender username or null, never email or user id), `admin_set_feedback_status(id, status)`; all raise `forbidden` for non-admins.
  - `export_my_data` recreated from its latest definition (`20261129000001`) with the user's feedback.
- Edge Function `supabase/functions/notify-feedback` (Deno): verifies the caller's JWT, atomically claims the caller's own not-yet-emailed row with the service role (idempotent; released again if sending fails), sends through the Resend REST API (`onboarding@resend.dev` → `FEEDBACK_TO_EMAIL`, subject `[Feedback] <category> - v<version>`, HTML-escaped HTML part + text part), returns only generic errors, CORS limited to the site, its Vercel previews and localhost. Feedback is saved even when the email fails.
- `/admin` (More → Admin, shown only when `am_i_admin()`; everyone else gets the normal Not Found page): stat tiles, CSS bar charts per day (`utils/adminCharts.js`), 7/30/90-day range, feedback inbox with status filter and "Mark reviewed / resolved" (optimistic with rollback), link to the Vercel Analytics dashboard.
- `@vercel/analytics` (`<Analytics />`, production builds only; same-origin `/_vercel/insights`).
- `.github/dependabot.yml`: npm in `/web` and GitHub Actions, weekly.

### Security
- `Cross-Origin-Opener-Policy: same-origin`; `/_vercel/*` excluded from the SPA rewrite. Existing nosniff, Referrer-Policy, X-Frame-Options DENY + `frame-ancestors 'none'`, HSTS (2 years, includeSubDomains, preload) and Permissions-Policy (`geolocation=(self)`) kept and now covered by `csp.test.js`. Edge Function URLs are covered by `connect-src https://*.supabase.co`.

### Migrations
- `20261129000004_feedback_admin.sql`

## [1.5.1] - 2026-11-29

### Security
- **Friend-request email privacy.** Requests sent from the global leaderboard stored the target's real email in `friend_requests.email`, which the sender could read with a direct REST select (`select email from friend_requests`). New column `friend_requests.target_user_id` (FK to `profiles`, `on delete cascade`); global rows now have `email = null` (check constraint `friend_requests_target_shape`). Existing rows were converted by `app_private.backfill_global_request_targets()` (stale rows for deleted accounts removed). `authenticated` can now select only `id, requester, via, created_at` from `friend_requests`.
- Recreated from their latest definitions: `send_friend_request`, `send_friend_request_to_user` (never reads the target's email any more), `list_friend_requests` and `accept_friend_request` / `remove_friend` (incoming = typed email **or** target id), `get_global_leaderboard` (`requested` matches global requests by id only), `export_my_data` (sent global requests resolve the username by id). The two request kinds are never matched against each other (no auto-accept, dedupe or `requested` flag across kinds), so nobody can learn which username owns an email address; accepting either kind clears both via the new helper `app_private.delete_requests_between(a, b)`.
- `block_user` also deletes an existing friendship, and an unknown user id now returns the same `{ ok: true }` instead of a foreign-key error (no "profile exists" signal).
- CSP: the inline theme script in `index.html` (blocked by `script-src 'self'`) moved to `public/theme-init.js` (precached by the service worker, excluded from the SPA rewrite). Removed the unused `https://api.aladhan.com` from `connect-src`. New `src/utils/csp.test.js` guards inline scripts, `script-src`, unknown origins and the security headers.

### Fixed
- **Challenge rewards** no longer cascade from `challenges` (`challenge_rewards_challenge_id_fkey` dropped; new `title` column). `leave_challenge` by an owner and `delete_my_account` hand a friend challenge to the earliest-added accepted member (`app_private.hand_over_challenges`); only a challenge nobody else joined is deleted. Previously the owner leaving a completed challenge, or deleting their account, removed every member's earned points.
- `create_challenge` daily limit uses `app_private.now()` (and sets `created_at` from it).
- **Asr default.** `update_settings` used to merge `default_settings()` (including `asr: 'standard'`) into every stored profile, so a stored `asr: 'standard'` cannot be distinguished from a real choice. Profiles without `madhab` get `madhab = 'hanafi'` (`app_private.backfill_default_madhab()`); `update_settings` now stores only the submitted keys and `profiles.settings` defaults to `'{}'` (all SQL readers already apply defaults via `setting_bool` / `default_settings() || settings`). Client: `getPrayerConfig` trusts a legacy `asr` only when it is `'hanafi'`; `DEFAULT_SETTINGS.madhab = 'hanafi'`; the Profile Asr chips and method select read `getPrayerConfig`.
- **Time zones.** `minutesUntil(hhmm, now, timeZone)` reads `HH:MM` on the profile timezone's wall clock (new `minutesOfDayInTimeZone` in `utils/dates.js`); used by the Today reminders / "in X min" label and the Ramadan iftar/sehri countdown. `ModeProvider` now sits inside `AuthProvider` and uses `useToday()` for the Ramadan day. The prayer-times cache key includes the timezone; `calculatePrayerTimes` no longer falls back to the UTC date.
- Announcements: `hideIf` now hides a card when the setting is **on** (the global-leaderboard card was shown only to people who had already joined).
- Friend challenge owner button reads "Leave" when another member joined (ownership passes on), "Delete" otherwise (`utils/challenges.js`).

### Removed
- Dead Aladhan code (`buildAladhanUrl`, `parseAladhan`, `toAladhanDate`, `METHODS` alias), its e2e route mock, and the Profile City/Country fields (prayer times use the location from the Times page; the stored values stay in settings and the export).

### Changed
- CI: npm cache in `setup-node`, and a concurrency group that cancels superseded pull-request runs.
- Docs: `docs/ARCHITECTURE.md` and README refreshed (on-device `adhan`, PostgreSQL 17, current test counts, CSP, how to run e2e locally with the local anon key).

### Migrations
- `20261129000001_friend_request_privacy.sql`
- `20261129000002_challenge_rewards_and_fixes.sql`
- `20261129000003_settings_madhab.sql`

## [1.5.0] - 2026-11-14

### Added
- Dedicated What's New screen (`/whats-new`) displaying application release history with highlights and "New" badge indicators.
- Single source of truth for releases and announcements in `web/src/data/releases.js`.
- Horizontal swipeable announcement carousel (`AnnouncementCarousel.jsx`) on Today and Ramadan Today screens using CSS scroll-snap, with dots indicators, desktop navigation arrows, keyboard accessibility, and reduced-motion support.
- Generalized gold notification dot badges across navigation tabs and More settings based on active, undismissed announcements.
- Version display in `web/package.json` (`1.5.0`) exposed via `__APP_VERSION__` Vite define, with secondary build stamp display on the More screen.
- Automatic migration of legacy announcement dismissal key (`zn_announce_global` -> `zn_dismissed_announcements`).

## [1.4.3] - 2026-11-14

### Changed
- Persistent `<audio>` element rendered with inline `display: block` (fixed 1px×1px, 0.01 opacity, pointer-events none, aria-hidden), overriding browser user-agent `audio:not([controls]) { display: none }` as an experiment for background playback notifications. Note: Android lock-screen controls still don't appear on some devices (e.g. iQOO) — planned fix in the v2.0 Android app.
- Experiment toggle on `/quran?debug=1`: "Show native audio controls" with persistent `<audio controls>` element mounted full-width inside the diagnostics card via React portal without playback interruption. Persisted in `localStorage` (`zn_show_native_audio_controls`).
- Diagnostics enhanced to report computed `visibility`, `opacity`, `width / height`, `controls` attribute status, and viewport intersection (`getBoundingClientRect`).

## [1.4.2] - 2026-11-14

### Added
- Hidden diagnostics card on `/quran?debug=1` refreshing every second for MediaSession and `<audio>` element state.
- One-tap "Copy diagnostics" button generating a formatted debug report for clipboard.
- Unique build stamp (`__BUILD__`) injected into Vite build and service worker cache version (`sw.js`), displayed as small text on the More screen (`/more`).

### Fixed
- MediaSession setup hardening: re-setting metadata immediately upon `play()` resolution and during `onPlaying`, enforcing absolute artwork URLs (`window.location.origin`), and synchronizing `mediaSession.playbackState` (`playing`, `paused`, `none`). Note: Android lock-screen controls still don't appear on some devices (e.g. iQOO) — planned fix in the v2.0 Android app.

## [1.4.1] - 2026-11-14

### Fixed
- Asr madhab calculation bug: unified `getPrayerConfig` to map legacy configuration keys (`settings.asr`, numeric method IDs) with precedence and defaulted to Hanafi (2x shadow).
- Selected madhab and calculation method pills reflect effective configuration with toast feedback on update.
- Timetable layout polish on `/times`: removed duplicate headers and deduplicated Next prayer badges.
- Re-anchored lock screen / media session notification playback controls for track skip and seek.

## [1.4.0] - 2026-11-14

### Added
- On-device offline prayer times powered by `adhan` (adhan-js), eliminating external API dependency for timings.
- Location support with "Use my location" (`navigator.geolocation`) and city search via Open-Meteo geocoding API (`https://geocoding-api.open-meteo.com`).
- Privacy-first location storage: latitude and longitude are rounded to 2 decimal places (~1 km radius) before persisting.
- Calculation method settings: Karachi (default for India / Pakistan), MWL, ISNA, Umm al-Qura, Egyptian, Dubai, and Singapore.
- Asr calculation madhab setting: Hanafi (default, 2x shadow) and Shafi / Standard (1x shadow).
- High-latitude rules support: None, Middle of the night, Seventh of the night, and Twilight angle rule.
- Isha end time preference: Until Fajr (default) or Islamic Midnight.
- Dedicated `/times` page featuring today's prayer timetable, next 7 days schedule, interactive location search/detection, and calculation settings.
- "Now" card on Today screen displaying current prayer period, next prayer, and live countdown timer.
- Location prompt card on Today and Times screens when location is not yet configured.
- Database migration `20261115000001_prayer_location.sql` extending `update_settings` with input validation for coordinates, location labels, methods, madhabs, and rules, and updating `export_my_data`.
- CSP update in `vercel.json` permitting `https://geocoding-api.open-meteo.com` and enabling `geolocation=(self)` in Permissions-Policy.

## [1.3.2] - 2026-11-14

### Added
- Browse Quran with toggle between "By Surah" and "By Juz".
- "By Juz" collapsible accordion with 30 Juz sections showing Arabic names and surahs starting in each Juz.
- "By Surah" collapsible accordion with 12 groups of 10 surahs (1-10, 11-20, ... 111-114) and instantaneous search filtering by surah name or number.
- `juzStart` property added to all 114 surahs and exported 30-Juz metadata list `JUZ_LIST` in `assets/surahs.js`.
- LocalStorage persistence for selected browse mode and last opened collapsible section.
- Playing indicator and highlighted styling on currently playing surah across all sections.
- Quran mini player seek controls: -10s rewind and +10s forward buttons, plus an accessible draggable seeker progress bar.
- Interactive "Now Playing" sheet opened by tapping mini-player title, featuring full Arabic and English titles, reciter name, duration slider, -10s/+10s seek buttons, play/pause, and previous/next surah navigation.
- Full Media Session API handlers for `seekbackward`, `seekforward`, `seekto`, `previoustrack`, and `nexttrack`.

## [1.3.1] - 2026-11-14

### Fixed
- Rewind on resume: 3s rewind on resume after pause, 5s rewind on resume khatam / app reload, and proportional duration-fraction mapping with 5s rewind when switching reciters mid-surah.
- Reliable listening time tracking: accurate accumulation of real played seconds (ignoring seeks), 30s interval flushing, and automatic flushes on pause, track end, surah change, reciter change, visibility change (hidden), and pagehide.
- Fixed 0s listening time display bug caused by accessing `.seconds` on numeric summary values, with immediate refresh after flushes.
- Ayah-based Khatam listening progress: calculated proportionally across total Quran ayahs (6,236) using `assets/surahs.js` with 1-decimal precision under 10%.

## [1.3.0] - 2026-11-14

### Added
- Quran audio listening streamed from mp3quran.net public API v3.
- Curated list of 7 Hafs 'an 'Asim Murattal reciters matched at runtime: Yasser Al-Dosari (default), Mishary Rashid Alafasy, Abdul Rahman Al-Sudais, Maher Al-Muaiqly, Saad Al-Ghamdi, Mahmoud Khalil Al-Husary, and Abdul Basit Abdul Samad.
- Static dataset of all 114 Surahs (`web/src/assets/surahs.js`) with Arabic names, English titles, ayah counts (6,236 total), and revelation types (Makki/Madani), validated by unit tests.
- "Continue my khatam" listening mode with automatic progression from Surah 1 to 114, progress tracking, and debounced 15-second bookmarking.
- Friday Sunnah recitations card automatically displayed on Jumu'ah (`isoWeekday(today) === 5`) featuring Surahs Al-Kahf (18), Al-Jumu'a (62), Al-Munaafiqoon (63), Al-A'laa (87), and Al-Ghaashiya (88).
- Global mini-player bar fixed above bottom navigation with play/pause, close button, playback progress bar, and tap-to-navigate.
- Full Media Session API integration for background playback controls, lock screen metadata, artwork, track seeking, and track skipping.
- Listening time accumulation (counted only when visible or media session active) flushed periodically via `add_listen_seconds` (up to 300s per call).
- Database tables `quran_listen_progress` and `quran_listen_logs` with row-level security and `SECURITY DEFINER` RPCs (`set_listen_position`, `add_listen_seconds`, `get_listen_summary`).
- Updated `export_my_data` RPC to include `listenProgress` and `listenLogs` in the GDPR export archive.

### Security
- Quran listening is strictly private: never awards leaderboard points, never marks Quran pages as read automatically, and is never exposed to friends or global leaderboards.
- Audio streaming uses client-side fetching from mp3quran.net with Content Security Policy (`media-src` and `connect-src`) allowances in `web/vercel.json`.

## [1.2.1] - 2026-11-14

### Added
- Responsive desktop layout for screens ≥ 1100px with a fixed 240px left sidebar and wide content canvas (max-width 1120px).
- Fixed left sidebar component (`Sidebar.jsx`) displaying app branding, full navigation items (with Ramadan mode synchronization), active state indicators, Friends "new" dot, and user profile shortcut.
- Two-column responsive layout grid (`.layout-2col`) for Today (Namaz on left; Zikr, Quran today, Nafl, and Hadith on right), Ramadan mode, Track (/streak), and Friends.
- Masonry-like 2-column settings grid (`.profile-grid`) on Profile using CSS columns with `break-inside: avoid`.
- Expanded 3-4 column layout for Badges (`.badges-grid`) and 2-column layout for Weekly report (`.report-2col`).
- Focused max-width 760px single-column layout (`.page--narrow`) on desktop for More, Quran, Nafl, History, Badges, and Challenges.
- Desktop toast repositioning to the bottom-center of the main content area without mobile bottom-nav offsets.

### Changed
- Tablet breakpoint (768px–1099px): `.page` and `.bottom-nav__inner` widen to max-width 720px while retaining mobile bottom navigation.
- Pure CSS media query switching between mobile bottom navigation and desktop sidebar without JavaScript width detection or layout shift.
- Mobile viewport (< 768px) remains strictly unchanged in element ordering, touch targets, and visual presentation.

## [1.2.0] - 2026-11-14

### Added
- Dedicated **More** navigation tab (`/more`) with large, accessible rows for Profile & settings, Nafl, Log and edit, Weekly report, Badges, Challenges, and Prayer times (flagged).
- User name and `@username` heading display at the top of the More screen.
- 7 muted, solid-colour theme palettes: `forest` (default evergreen), `sage` (herbal green), `coffee` (warm brown), `slate` (cool blue-grey), `plum` (muted purple), `terracotta` (warm rust), and `sand` (light theme with warm off-white background and dark text).
- Per-device theme persistence via `localStorage` (`zn_theme`).
- Interactive Theme picker card in Profile with accessible 44px round swatches, `aria-pressed` state, visible focus rings, and live preview.
- Dynamic `<meta name="theme-color">` synchronization with active palette background, maintaining Ramadan mode override (`#0B1020`) when active.
- WCAG AA relative luminance and contrast utility (`web/src/utils/contrast.js`) and comprehensive automated test suite (`web/src/utils/themes.test.js`) verifying ≥ 4.5:1 contrast across all palettes.

### Changed
- Bottom navigation updated to 5 core tabs: Today (`/`), Track (`/streak`), Quran (`/quran`), Friends (`/friends`), and More (`/more`) in normal mode; Ramadan (`/`), 30 days (`/ramadan/map`), Quran, Friends, and More in Ramadan mode.
- More tab highlights as active whenever viewing any sub-page listed within More (`/profile`, `/nafl`, `/history`, `/report`, `/badges`, `/challenges`, `/times`).
- Relocated secondary navigation links from Profile into the dedicated More tab.

## [1.1.0] - 2026-11-13

### Added
- Opt-in global leaderboard displaying the top 50 active users by points across week, month, and all-time periods.
- Unique public usernames (`^[a-z][a-z0-9_]{2,19}$`) with case-insensitive uniqueness and reserved name validation.
- Add-friend-by-tap functionality directly from the Global tab without needing the other user's email address.
- Mutual user blocking and unblocking via `friend_blocks`, automatically purging pending requests in both directions.
- "New: Global leaderboard" dismissible banner on Today and Ramadan Today screens (active for 7 days post-launch).
- Gold dot badge on the bottom navigation "Friends" tab indicating the new feature while the announcement is unread.
- User profile toggle `showOnGlobal` (default: false), requiring a chosen username before activation.

### Changed
- `list_friend_requests`: incoming and outgoing global requests return username and hide recipient/sender email addresses.
- `export_my_data`: updated export payload to include public username, blocked users list, and outgoing request usernames for global requests.

### Security
- Privacy-first global leaderboard: email addresses, real names, heatmaps, Quran streaks, nafl logs, and weekly reports are never exposed to public view.
- Friend requests initiated by user ID resolve target emails server-side; target email addresses are never returned to the client.
- Outgoing friend requests to a user who has blocked the requester return generic success responses invisibly without creating database records.
- Enforced `SECURITY DEFINER` constraints and revoked direct table writes on `friend_blocks` and `profiles.username` for `anon` and `authenticated` roles.
- Explicit permissions revocation on internal `app_private` helper functions from public roles.

## [1.0.0] - 2026-11-11

### Added
- Namaz tracking for five daily prayers (Fajr, Dhuhr, Asr, Maghrib, Isha) with Jamaat, Alone, Missed, and Qaza logging.
- Zikr tracking for Morning and Evening azkar routines with daily completion bonus points.
- Quran logging with quarter-para precision, page count tracking, and Khatam completion progress.
- Private Nafl prayers tracking (Tahajjud, Ishraq, Duha, Awwabin, and Ramadan Taraweeh/fasts).
- Activity heatmaps and streaks with yearly grids, monthly views, and consistency calculations.
- Friends system with leaderboard rankings, head-to-head points comparisons, and shared group challenges.
- Ramadan mode featuring automatic or manual activation, Sehri/Iftar countdowns, and a 20-rakat Taraweeh tracker.
- Automated weekly spiritual progress report with breakdown metrics and tailored insights.
- System of 11 verifiable badges and milestones awarded by server-side evaluation.
- Localized prayer times computed via the Aladhan API with configurable calculation methods and Asr jurisprudence.
- Hijri calendar integration via `Intl` Umm al-Qura with manual day offset adjustment.
- Data export in JSON format and complete GDPR-compliant account deletion cascading all related records.
- Progressive Web App service worker supporting offline shell navigation and static asset caching.

### Security
- Server-side rule enforcement exclusively within PostgreSQL using `SECURITY DEFINER` RPCs (`search_path = public`).
- Enforced 3-day window for logging eligible prayers; changes to existing logs marked as edits earning zero points.
- SELECT-only Row Level Security (RLS) policies across all application tables.
- Revoked direct table modifications (`INSERT`, `UPDATE`, `DELETE`) for `anon` and `authenticated` roles.
- Friend invites keyed by email address to prevent account enumeration.

