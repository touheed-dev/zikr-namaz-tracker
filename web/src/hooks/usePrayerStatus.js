import { useMemo } from 'react';
import { useAuth } from '../context/AuthContext.jsx';
import { addDays } from '../utils/dates.js';
import { calculatePrayerTimes, getPrayerConfig } from '../utils/prayerTimes.js';
import { getPrayerStatus } from '../utils/prayerStatus.js';

/**
 * Live prayer status for `today` (profile date) at `now`, using the profile
 * location, calculation settings and jamaat times. Yesterday and tomorrow are
 * calculated too so the night (Isha after midnight) is right.
 */
export function usePrayerStatus(today, now) {
  const { user } = useAuth();
  const config = useMemo(() => getPrayerConfig(user?.settings), [user?.settings]);
  const timeZone = user?.timezone;
  const jamaat = user?.settings?.jamaat;

  const days = useMemo(() => {
    if (!today) return null;
    const calc = (dateISO) => calculatePrayerTimes({ ...config, dateISO, timeZone });
    return { yesterday: calc(addDays(today, -1)), today: calc(today), tomorrow: calc(addDays(today, 1)) };
  }, [today, config, timeZone]);

  const status = useMemo(() => (days
    ? getPrayerStatus(now, days.today, {
      ishaEnd: config.ishaEnd, jamaat, yesterday: days.yesterday, tomorrow: days.tomorrow,
    })
    : null), [days, now, config.ishaEnd, jamaat]);

  return { status, timeZone, jamaat: jamaat || {} };
}
