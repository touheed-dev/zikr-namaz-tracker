/**
 * Single source of truth for app releases and feature announcements.
 * Array ordered newest first.
 *
 * Each release:
 * - version: Semver string matching web/package.json
 * - date: YYYY-MM-DD string
 * - title: User-facing release title
 * - highlights: Array of short user-facing strings describing changes
 * - announcement?: Optional announcement card shown on Today screens:
 *     - id: Unique announcement identifier (e.g. 'prayer-times')
 *     - title: Headline for the card
 *     - body: Short summary
 *     - cta: { label: string, to: string }
 *     - icon: Icon name from Icon.jsx (e.g. 'clock', 'headphones', 'sparkle')
 *     - navDot?: Route string where a gold dot badge should appear (e.g. '/times', '/friends')
 *     - days?: Whole number 1..365; how many days after the release date the card shows (default 14)
 *     - hideIf?: Boolean user settings key; hides the card once user.settings[hideIf] === true
 *       (e.g. 'showOnGlobal' hides "join the global leaderboard" for people who already joined)
 */

export const RELEASES = [
  {
    version: '1.8.0',
    date: '2026-11-29',
    title: 'Jamaat times and live prayer status',
    announcement: {
      id: 'jamaat-times',
      title: 'Set your masjid jamaat times',
      body: 'Add your masjid’s jamaat times and see how long each prayer time has left.',
      cta: { label: 'Set jamaat times', to: '/times' },
      icon: 'clock',
      navDot: '/times',
      days: 30,
    },
    highlights: [
      'Add your own masjid jamaat times on the Prayer times page',
      'Today shows the current prayer, its time window and how long is left',
      'A red dot and "15 min left" when a prayer time is about to end',
    ],
  },
  {
    version: '1.7.0',
    date: '2026-11-29',
    title: 'Sign in with Google',
    announcement: {
      id: 'google-signin',
      title: 'Sign in with Google',
      body: 'Sign in with your Google account, or connect it to your account in Profile.',
      cta: { label: 'Open Profile', to: '/profile' },
      icon: 'user',
    },
    highlights: [
      'Continue with Google on the sign-in and sign-up pages',
      'Profile > Sign-in methods: see how you sign in and connect Google to an existing account',
      'A quick security check on sign-in, sign-up and password reset keeps bots out',
    ],
  },
  {
    version: '1.6.0',
    date: '2026-11-29',
    title: 'Send us feedback',
    announcement: {
      id: 'feedback',
      title: 'Send us feedback',
      body: 'Found a bug or have an idea? Tell us from the new Developer page.',
      cta: { label: 'Send feedback', to: '/developer' },
      icon: 'code',
      navDot: '/developer',
    },
    highlights: [
      'New Developer page in More: the app is open source, with a link to the code',
      'Send feedback (bug, suggestion or other) right from the app, once a day',
      'Stronger security settings for the website',
      'Anonymous, cookie-free page visit counts so we can see which screens are used',
    ],
  },
  {
    version: '1.5.1',
    date: '2026-11-29',
    title: 'Privacy and reliability fixes',
    highlights: [
      "Friend requests sent from the global leaderboard no longer keep the other person's email address",
      'Your theme shows straight away when the app opens',
      'Asr times default to Hanafi. If you follow Shafi times, choose Shafi once on the Times page',
      'Countdowns, reminders and the Ramadan day follow your profile time zone',
      'Challenge points you earned stay yours, even if others leave or delete their account',
      'Blocking someone also removes them from your friends',
    ],
  },
  {
    version: '1.5.0',
    date: '2026-11-14',
    title: "What's New & Announcements",
    highlights: [
      "Dedicated What's New screen to browse updates and new features anytime",
      'Interactive announcement carousel highlighting recent additions',
      'Clear version display and update indicators in More settings',
    ],
  },
  {
    version: '1.4.3',
    date: '2026-11-14',
    title: 'Audio playback improvements',
    highlights: [
      'Behind-the-scenes work on background audio',
    ],
  },
  {
    version: '1.4.2',
    date: '2026-11-14',
    title: 'Version info',
    highlights: [
      'App version now shown on the More page',
    ],
  },
  {
    version: '1.4.1',
    date: '2026-11-14',
    title: 'Hanafi Asr Default & Timetable Polish',
    highlights: [
      'Default Asr prayer calculation set to Hanafi jurisprudence',
      'Refined 7-day prayer timetable view with compact timings',
      'Smoother seek and skip buttons in the Quran player',
    ],
  },
  {
    version: '1.4.0',
    date: '2026-11-14',
    title: 'Offline Prayer Times',
    announcement: {
      id: 'prayer-times',
      title: 'Offline prayer times',
      body: 'Calculate accurate daily prayer times offline with custom location and calculation methods.',
      cta: { label: 'View timetable', to: '/times' },
      icon: 'clock',
      navDot: '/times',
    },
    highlights: [
      'Accurate daily prayer times calculated completely on-device without internet',
      'Automatic location detection and global city search with privacy rounding',
      'Dedicated Prayer Times page with daily timetable and next 7 days schedule',
      'Live countdown timer to the next prayer on your Today screen',
      'Custom calculation methods (Karachi, MWL, ISNA, Umm al-Qura) and Asr madhabs',
    ],
  },
  {
    version: '1.3.2',
    date: '2026-11-14',
    title: 'Browse Quran by Juz & Seek Controls',
    highlights: [
      'Browse the Quran by 30 Juz sections or by 114 Surahs with instant search',
      'Draggable seeker progress bar and ±10s skip buttons in the mini-player',
      'Expandable Now Playing sheet with Arabic titles, reciter names, and duration',
    ],
  },
  {
    version: '1.3.1',
    date: '2026-11-14',
    title: 'Quran Listening Fixes',
    highlights: [
      'Smart rewind on resume so you never miss an ayah after pausing',
      'Accurate listening time tracking and daily Khatam progress',
      'Seamless recitation position bookmarks across devices',
    ],
  },
  {
    version: '1.3.0',
    date: '2026-11-14',
    title: 'Quran Audio Listening',
    announcement: {
      id: 'quran-listen',
      title: 'Listen to the Quran',
      body: 'Stream beautiful recitations from curated reciters with khatam progress tracking.',
      cta: { label: 'Listen now', to: '/quran?tab=listen' },
      icon: 'headphones',
      navDot: '/quran',
    },
    highlights: [
      'Crystal-clear audio streaming from 7 renowned Hafs reciters',
      'Continue My Khatam mode with automatic surah-by-surah progression',
      'Friday Sunnah recitations card featuring Surah Al-Kahf on Jumu’ah',
      'Floating mini-player bar with convenient playback controls',
      'Strictly private listening history and progress',
    ],
  },
  {
    version: '1.2.1',
    date: '2026-11-14',
    title: 'Desktop Layout',
    highlights: [
      'Clean desktop sidebar navigation for larger screens and laptops',
      'Spacious two-column layout for Today dashboard and Ramadan tracking',
      'Optimized wide views for streak heatmaps and friend leaderboards',
    ],
  },
  {
    version: '1.2.0',
    date: '2026-11-14',
    title: 'More Tab & Colour Themes',
    highlights: [
      'Dedicated More tab bringing settings, Nafl, and reports together',
      '7 beautiful earthy colour themes including Forest, Sage, Coffee, and Sand',
      'Instant theme preview with automatic system contrast support',
    ],
  },
  {
    version: '1.1.0',
    date: '2026-11-13',
    title: 'Global Leaderboard',
    announcement: {
      id: 'global-leaderboard',
      title: 'Global leaderboard',
      body: 'Show yourself on the leaderboard and add friends with a tap.',
      cta: { label: 'Take a look', to: '/friends?tab=global' },
      icon: 'sparkle',
      navDot: '/friends',
      hideIf: 'showOnGlobal',
    },
    highlights: [
      'Opt-in global leaderboard with weekly, monthly, and all-time rankings',
      'Custom public usernames with privacy protection for personal data',
      'Add friends directly from the leaderboard with a single tap',
    ],
  },
  {
    version: '1.0.0',
    date: '2026-11-11',
    title: 'Initial Release',
    highlights: [
      'Daily Namaz tracking with Jamaat, Alone, and Qaza logging',
      'Morning and Evening azkar routines with daily bonus points',
      'Quran reading log with Khatam completion tracking',
      'Private voluntary Nafl prayers tracking',
      'Friends leaderboards, streaks, and shared spiritual challenges',
      'Ramadan mode with Sehri and Iftar countdowns',
    ],
  },
];
