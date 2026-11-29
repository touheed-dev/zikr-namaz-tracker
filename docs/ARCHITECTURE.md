# Architecture & Verification

This document details the architectural decisions, security model, database schema design, and verification records for the Zikr & Namaz Tracker.

---

## 1. How the rules are enforced

All state mutations in the application go through `SECURITY DEFINER` functions in PostgreSQL (`set search_path = public`) that execute with elevated permissions, enforce `auth.uid()`, and validate every input argument. Direct `INSERT`, `UPDATE`, and `DELETE` permissions are revoked on every table for both `anon` and `authenticated` roles. Row Level Security (RLS) contains **only SELECT policies**, ensuring that even if table write permissions were inadvertently granted, direct writes would still be blocked by RLS.

### Rules Matrix

| Rule | Enforcement Location | Description |
|---|---|---|
| Local "Today" computation | `app_private.user_today` | `(now() at time zone profiles.timezone)::date`, determined strictly from the database server clock. |
| Future dates rejected | `app_private.check_log_date` | Logs dated past the user's localized "today" trigger exceptions. |
| 3-day eligibility window | `set_prayer` | Points are awarded only when `p_date >= today - 2`. Entries outside this window are recorded with 0 points. |
| Edits earn 0 points | `set_prayer`, `set_zikr` | Changing an existing record marks it `edited = true` with 0 points permanently. |
| Clearing is an edit | `set_prayer` | Unmarking a prayer sets `status = null` with `edited = true`. Rows are never physically deleted. |
| Qaza transitions | `set_prayer` | Only non-edit transitions are `missed → qaza` and `none → qaza` (+2 points once, records `qaza_at`). |
| Duplicate submissions | `set_prayer` | Submitting the same status consecutively (e.g. accidental double tap) is treated as a no-op, not an edit. |
| Daily bonuses | `app_private.points_between` | Day bonuses (+3 for completing both morning and evening azkar, +5 for all 5 daily prayers) require eligible, non-edited rows. |
| Challenge rewards | `create_challenge`, `check_challenges` | Built strictly from fixed templates with server-set rewards. Rewards are granted once per member from eligible, non-edited logs. Max 1 open challenge per template. |
| Friend privacy | `get_leaderboard`, `friend_heatmap`, `friend_quran_streak` | Friends see only display name, points, and streak by default. Heatmaps and Quran streaks require explicit opt-in. Nafl, Ramadan items, and weekly reports are strictly private. |
| No account enumeration | `send_friend_request` | Returns identical generic responses regardless of whether the invited email exists in the database. |
| Opt-in global leaderboard | `set_username`, `update_settings`, `get_global_leaderboard`, `app_private.is_user_active` | Users must set a public username (`^[a-z][a-z0-9_]{2,19}$`) and toggle `showOnGlobal = true`. Inactive users (>7 days without a prayer log in their timezone) are omitted. |
| Global leaderboard privacy | `get_global_leaderboard` | Returns only username, points, streak, and relationship status (`isMe`, `isFriend`, `requested`). Real names, emails, heatmaps, and logs are never exposed. |
| Tap-to-add friend requests | `send_friend_request_to_user`, `list_friend_requests` | Global friend requests store `via = 'global'` and the target's **user id** (`target_user_id`); the target's email is never read, stored or returned (v1.5.1). Typed-email and global requests are never matched against each other, so no response reveals which username owns an email. |
| No email through REST | column grants on `friend_requests` | `authenticated` may only select `id, requester, via, created_at`. `email` and `target_user_id` are readable only inside the RPCs (v1.5.1). |
| User blocking | `block_user`, `unblock_user`, `list_blocked`, `friend_blocks` | Blocking ends an existing friendship and wipes pending requests between both parties. An unknown user id gets the same `{ ok: true }` as a real block (no existence signal). Outgoing requests from blocked users return generic success responses invisibly without creating a row. |
| Rewards survive others | `challenge_rewards`, `app_private.hand_over_challenges` | A reward row belongs only to the member who earned it (no cascade from the challenge). When an owner leaves or deletes their account, ownership passes to the earliest-added accepted member; a challenge nobody else joined is deleted (v1.5.1). |
| Feedback | `submit_feedback`, `my_feedback_cooldown`, `public.feedback` | One feedback per user per rolling 24 h (`app_private.now()`), control characters stripped, every field validated. Own rows readable only. Emailed to the owner by the `notify-feedback` Edge Function (service role server-side, JWT + ownership check, idempotent `emailed_at` claim, HTML-escaped). (v1.6.0) |
| Admin | `app_private.admins`, `am_i_admin`, `admin_stats`, `admin_list_feedback`, `admin_set_feedback_status` | Admins are added by hand in the SQL editor (no migration inserts one). Every admin RPC raises `forbidden` for others; stats are aggregates only (no ids, names, usernames or emails); the inbox shows the sender's username if set, never an email. `/admin` renders Not Found for non-admins. (v1.6.0) |
| Google sign-in & bot protection | `api/auth.js`, `/auth/callback`, `utils/authConfig.js`, `components/ui/Turnstile.jsx`, `app_private.handle_new_user` | Behind `VITE_GOOGLE_AUTH_ENABLED` and `VITE_TURNSTILE_SITE_KEY` (unset locally and in CI, so nothing changes there). OAuth profiles take their name from `name` / `full_name`; the first Google sign-in adopts the device timezone once. A sign-in method can be disconnected only while another remains. Forgot-password answers are identical for every address. (v1.7.0) |
| Stored settings = explicit choices | `update_settings`, `app_private.setting_bool`, `app_private.user_json` | Since v1.5.1 `profiles.settings` stores only what the user chose (`'{}'` for new profiles). Every reader applies `default_settings()`. |
| Quran listening privacy | `set_listen_position`, `add_listen_seconds`, `get_listen_summary` | Strictly private. Listening NEVER awards leaderboard points and never marks Quran pages as read automatically. Seconds addition capped at 300 per call and 86,400 daily. |

### Private schema (`app_private`)

Internal helper functions that operate on arbitrary user IDs (such as `points_between`, `user_today`, `is_blocked_by`, `is_user_active`, etc.) reside in the `app_private` schema. PostgREST does not expose this schema via the REST API, and execution permissions are explicitly revoked from `public`, `anon`, and `authenticated` roles.

---

## 2. Schema refinements

The following design decisions extend the base data model to ensure auditability and security:

- **`friend_requests(requester, email, target_user_id, via)`**: Requests the sender typed (`via = 'email'`) are keyed by that email, so invitations to unregistered emails look identical to registered accounts (no enumeration). Requests from the global leaderboard (`via = 'global'`) are keyed by `target_user_id` with `email = null` (check constraint `friend_requests_target_shape`). Accepted connections migrate to `friendships(requester, addressee)`, which holds canonical, unordered friendship pairs.
- **`challenges.template` and `challenges.weekdays`**: Group challenges can only be instantiated from validated templates. The server enforces target criteria, duration, and reward points. `weekdays` enables specialized recurrence (e.g. Friday Jumuah, weekend consistency).
- **`challenge_rewards(challenge_id, user_id, points, granted_on, title)`**: Records reward points earned by individual participants upon challenge completion, ensuring rewards register in the appropriate leaderboard scoring window. Since v1.5.1 `challenge_id` is no longer a foreign key: deleting or handing over a challenge never removes points someone already earned, and `title` keeps the name for the data export.
- **`badge_defs.target` / `sort`**: Defines milestone tiers and server-side evaluation formulas ("12 / 40 days") populated directly via migrations.
- **`app_private.now()`**: Wraps the PostgreSQL `now()` timestamp. Production instances execute against the real system clock, while SQL test transactions replace this function temporarily to test edge cases across midnight and calendar year boundaries.
- **Global leaderboard (`20261113000001_global_leaderboard.sql`)**:
  - `profiles.username`: Unique case-insensitive lowercase string with regex enforcement (`^[a-z][a-z0-9_]{2,19}$`) and reserved keyword filters.
  - `friend_blocks`: Blocker-to-blocked relationship table with RLS (`blocker = auth.uid()` SELECT only) and cascade deletions.
  - `get_global_leaderboard`: Dynamically ranks the top 50 active, opted-in profiles based on period boundaries computed in the viewer's local timezone.
- **Quran listening (`20261114000001_quran_listening.sql`)**:
  - `quran_listen_progress`: Stores current listening bookmark per user (`reciter`, `surah` [1..114], `position_seconds`, `updated_at`). RLS SELECT-only for owning user (`user_id = auth.uid()`), write grants revoked from `anon` and `authenticated`.
  - `quran_listen_logs`: Daily accumulated listening duration (`user_id`, `log_date`, `seconds`, primary key `(user_id, log_date)`). RLS SELECT-only for owning user, write grants revoked.
  - `set_listen_position(p_reciter, p_surah, p_position)`: Validates surah (1..114) and position (>= 0), upserts progress for `auth.uid()`.
  - `add_listen_seconds(p_seconds)`: Validates `p_seconds` between 1 and 300, checks against daily cap (86,400s), and aggregates into `quran_listen_logs` for user's local `today`.
  - `get_listen_summary()`: Returns today's seconds, 7-day week seconds, all-time total seconds, current position bookmark, and completed khatam surah count.
  - `export_my_data`: Updated to include `listenProgress` and `listenLogs` in full data export payload.
- **Prayer location (`20261115000001_prayer_location.sql`)**: `lat`/`lng` (rounded to 2 decimals), `locationLabel`, `method`, `madhab`, `highLat`, `ishaEnd` settings validated by `update_settings`.
- **v1.5.1 fixes (`20261129000001` – `20261129000003`)**: friend-request privacy (`target_user_id`, column grants, data fix), reward decoupling + owner hand-over, `create_challenge` on `app_private.now()`, `block_user` hardening, `madhab = 'hanafi'` backfill for profiles without an explicit choice, settings stored without defaults. The data fixes are small `app_private` functions (`backfill_global_request_targets`, `backfill_default_madhab`) so the SQL tests run exactly the same logic.

---

## 3. Frontend notes

- **Date Handling**: All calendar calculations use local `YYYY-MM-DD` strings constructed from discrete date parts (`src/utils/dates.js`). `toISOString()` is intentionally avoided to prevent timezone shifts across Greenwich. Local "today" is derived from the profile's registered IANA timezone.
- **API Architecture**: Client functions in `src/api/*` return raw data or throw structured error objects. Expired sessions or 401 responses trigger state cleanup and redirect to `/login` with return-path preservation.
- **Optimistic UI Updates**: State changes for prayers, zikr, nafl, Quran, settings, and friend requests update optimistically with rollback and error toast notifications on network failure. In-flight requests lock repetitive button triggers.
- **Quran Audio Player**: Audio is streamed on demand from mp3quran.net public API v3 (Hafs 'an 'Asim Murattal reciters). Reciters metadata is cached in `localStorage` for 7 days. Audio element persists globally across route navigation. Background playback and lock screen controls are managed via the Media Session API. Playback position is bookmarked every 15s in Khatam mode, and listening seconds are accumulated and flushed every 60s when visible or playing via Media Session.
- **Prayer Times & Hijri Dates**: Prayer times are calculated on the device with the `adhan` library (`src/utils/prayerTimes.js`, works offline) from the profile location and calculation settings via `getPrayerConfig`. Times are formatted as `HH:MM` in the **profile timezone**; countdowns (`minutesUntil(hhmm, now, timeZone)`), the Ramadan day number (`ModeContext` uses `useToday()`) and the per-day cache key all use that same timezone. The default Asr madhab is Hanafi; a legacy `asr: 'standard'` value is not treated as a Shafi choice (it was stamped as a default by older versions). City search uses Open-Meteo geocoding. Hijri dates are derived from the browser's `Intl` API using the Umm al-Qura calendar with manual offset calibration (`zn_hijri_offset`).
- **Hadith Integrity**: `src/assets/hadith.js` stores exactly 10 authentic hadith narrations. A unit test verifies SHA-256 fingerprints of every Arabic text, English translation, and source citation. Hadith selection rotates deterministically per calendar day.
- **Service Worker (`public/sw.js`)**: Supabase and third-party API requests use a network-only strategy. Document navigations follow network-first with an offline fallback page. Version-stamped asset bundles are cached cache-first. `/theme-init.js` is precached and served network-first with the cached copy offline.
- **Content Security Policy (`web/vercel.json`)**: `script-src 'self'` with no inline scripts. The palette is applied before first paint by `public/theme-init.js` (a same-origin file, excluded from the SPA rewrite) instead of an inline script. `src/utils/csp.test.js` fails the build if an inline script appears in `index.html`, if `unsafe-inline`/`unsafe-eval` is added to `script-src`, or if any external origin used in `src/` is missing from the CSP.
- **Releases & announcements (`src/data/releases.js`)**: single source for the version shown in More, the What's New page and the announcement carousel. A card is visible for `days` days after its release date (optional per announcement, whole number 1–365, default 14; e.g. `days: 30` keeps a card up for a month), can be dismissed, and `hideIf: '<booleanSetting>'` hides it once the user has turned that setting on. `navDot: '/route'` adds a gold dot to that navigation item while the card is visible.
- **Prayer status (`src/utils/prayerStatus.js`)**: `getPrayerStatus(now, times, { ishaEnd, jamaat, yesterday, tomorrow })` is a pure function returning the current fard window (`start`, `end`, `jamaat`), `minutesLeft`, `warning` (0 < minutesLeft ≤ 15), the next prayer and `isForbiddenTime` (first 15 min after sunrise). Windows: Fajr→sunrise, Dhuhr→Asr, Asr→Maghrib, Maghrib→Isha, Isha→next Fajr or Islamic midnight. It reads no clock and no storage, so the planned Android notification can reuse it. Jamaat times live in settings (`jamaat`, validated by `update_settings`).
- **Reminders**: Azan alerts, Jamaat nudges, and Azkar reminders operate as unobtrusive in-app banners while the web application is active.

---

## 4. Key assumptions

- **Leaderboard Periods**: The week runs Monday through Sunday calculated in the viewer's timezone. "This month" reflects the calendar month, while "All time" persists cumulatively.
- **Qaza Scoring**: Qaza prayers logged within the 3-day window earn +2 points. Qaza recorded after the window earns 0 points but counts toward completion streaks.
- **Full-Day Bonus (+5)**: Awarded when all 5 obligatory daily prayers (Jamaat, Alone, or eligible Qaza) are marked within the 3-day window without subsequent edits.
- **Group Challenges**: Challenge days register when all participating members complete the required target on that calendar day.
- **Head-to-Head Comparison**: Comparisons evaluate total points accumulated within the selected timeframe, indicating the equivalent Jamaat prayers (+10) required to bridge the gap.
- **Jamaat Ratio**: Computed as `(Jamaat prayers logged in past 30 days) / (Total prayers marked in past 30 days)`.
- **Target Sizes**: Interface touch targets (including Taraweeh counter blocks and dismiss buttons) strictly adhere to minimum 44px boundaries.
- **Accessibility & Contrast**: Typography contrast across all surfaces meets or exceeds WCAG AA standards (minimum 4.5:1 ratio).

---

## 5. Verification

| Scope | Where | How |
|---|---|---|
| Migrations | CI `sql` job | Applied to a fresh **PostgreSQL 17** database by `supabase/tests/run.sh --fresh` (with the auth shim in `supabase/tests/shim/`), and again against the `supabase start` stack in the `e2e` job. |
| SQL tests | `supabase/tests/NN_*.test.sql` (12 files) | Anti-cheat rules, midnight shifts, privacy boundaries (including direct table selects), settings whitelists and defaults, challenges and rewards, badges, export, delete-account cascade, global leaderboard, friend-request privacy, Quran listening, prayer location, feedback rate limit and admin access. Each file is one rolled-back transaction. |
| Unit tests | `web/src/**/*.test.js` (136 tests) | `node --test` (Node 22+): dates/timezones, prayer times and live prayer status, announcements, CSP/headers, palettes and contrast, Quran audio helpers, hadith integrity, challenges, feedback form helpers, admin charts, sign-in configuration. |
| Edge Function | `supabase/functions/notify-feedback` | Not covered by automated tests (Deno; needs Resend). The e2e suite does not depend on it: the client treats the email as best effort. |
| End-to-end | `web/e2e/app.spec.js` (11 steps) | Playwright against a real local Supabase stack (`supabase start`); fails on any uncaught page error. |
| Lint & build | CI `web` job | `eslint --max-warnings 0`, Vite production build. |

### Running the end-to-end tests locally (PowerShell)

The e2e tests talk to the local Supabase stack directly, so they need its URL and anon key. Both are local development values printed by the CLI; nothing has to be copied anywhere by hand.

```powershell
npx supabase start            # needs Docker Desktop running
npx supabase status -o env | ForEach-Object {
  if ($_ -match '^API_URL="?([^"]+)"?$')  { $env:E2E_SUPABASE_URL = $Matches[1]; $env:VITE_SUPABASE_URL = $Matches[1] }
  if ($_ -match '^ANON_KEY="?([^"]+)"?$') { $env:E2E_SUPABASE_ANON_KEY = $Matches[1]; $env:VITE_SUPABASE_ANON_KEY = $Matches[1] }
}
cd web
npm run e2e
```

`npm run e2e` starts the dev server itself (`playwright.config.js`) and runs in the `Asia/Kolkata` timezone. Without `E2E_SUPABASE_ANON_KEY` the direct REST checks in the suite would be sent with an empty key and fail.

