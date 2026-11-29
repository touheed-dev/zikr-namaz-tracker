import { formatTime12, dateToHHMM, formatLiveCountdown } from '../../utils/prayerTimes.js';
import { formatWindow, formatLeft, formatJamaat } from '../../utils/prayerStatus.js';

/**
 * "Dhuhr · 12:25 – 4:24 pm · 1h 10m left", the jamaat time if set, and a red
 * dot + "15 min left" when the time is almost over (text, not colour only).
 * No sounds, no notifications.
 */
export function PrayerStatusLine({ status, timeZone, now }) {
  if (!status) return null;
  const { current, minutesLeft, warning, next, isForbiddenTime } = status;
  const nextIn = next ? formatLiveCountdown(next.start.getTime() - now.getTime()) : '';

  return (
    <div className="stack stack--sm prayer-status">
      {current ? (
        <div className="row row--wrap prayer-status__now" style={{ gap: 6, alignItems: 'baseline' }}>
          <span className="strong" style={{ fontSize: 16 }}>{current.name}</span>
          <span className="muted">·</span>
          <span>{formatWindow(current.start, current.end, timeZone)}</span>
          <span className="muted">·</span>
          {warning ? (
            <span className="prayer-status__warning" role="status">
              <span className="status-dot" aria-hidden="true" />
              <span className="strong">{formatLeft(minutesLeft)}</span>
            </span>
          ) : (
            <span className="strong" style={{ fontVariantNumeric: 'tabular-nums' }}>{formatLeft(minutesLeft)}</span>
          )}
        </div>
      ) : (
        <div className="small">
          <span className="strong">No fard prayer right now</span>
          {isForbiddenTime && <span className="muted"> · sunrise: avoid praying for a few minutes</span>}
        </div>
      )}
      {current?.jamaat && (
        <div className="small muted">Your masjid jamaat: <span className="strong">{formatJamaat(current.jamaat)}</span></div>
      )}
      {next && (
        <div className="small muted">
          Next: <span className="strong accent-color">{next.name}</span> at {formatTime12(dateToHHMM(next.start, timeZone))}
          {next.jamaat ? ` (jamaat ${formatJamaat(next.jamaat)})` : ''}
          {nextIn ? <> · in <span className="strong" style={{ fontVariantNumeric: 'tabular-nums' }}>{nextIn}</span></> : null}
        </div>
      )}
    </div>
  );
}
