import { useEffect, useState, useMemo } from 'react';
import { useAuth } from '../context/AuthContext.jsx';
import {
  getPrayerTimes,
  calculatePrayerTimes,
  getPrayerConfig,
} from '../utils/prayerTimes.js';

/**
 * On-device offline prayer times for a date using the user's location & calculation settings.
 */
export function usePrayerTimes(dateISO) {
  const { user } = useAuth();
  const config = useMemo(() => getPrayerConfig(user?.settings), [user?.settings]);

  const [state, setState] = useState(() => {
    if (!dateISO) return { times: null, error: null, loading: true };
    try {
      const times = calculatePrayerTimes({
        dateISO,
        ...config,
        timeZone: user?.timezone,
      });
      return { times, error: null, loading: false };
    } catch {
      return { times: null, error: null, loading: true };
    }
  });

  useEffect(() => {
    if (!dateISO) return undefined;
    let cancelled = false;

    getPrayerTimes({ dateISO, ...config, timeZone: user?.timezone })
      .then((times) => { if (!cancelled) setState({ times, error: null, loading: false }); })
      .catch((error) => { if (!cancelled) setState({ times: null, error, loading: false }); });

    return () => { cancelled = true; };
  }, [dateISO, config, user?.timezone]);

  // HH:MM strings in `times` are wall-clock times in this timezone
  return { ...state, timeZone: user?.timezone };
}
