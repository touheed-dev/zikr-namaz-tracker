import { useEffect, useState } from 'react';
import { admin } from '../api/index.js';
import { useAsync } from '../hooks/useAsync.js';
import { useToast } from '../context/ToastContext.jsx';
import { Card, Icon, LoadingBlocks, ErrorState, EmptyState } from '../components/ui/index.jsx';
import { PageHead } from '../components/layout/AppShell.jsx';
import { NotFound } from './Auth.jsx';
import { ADMIN_RANGES, FEEDBACK_STATUSES, barHeights, seriesTotal } from '../utils/adminCharts.js';
import { formatReleaseDate } from '../utils/dates.js';

const ANALYTICS_URL = 'https://vercel.com/dashboard';

const TOTALS = [
  ['users', 'Users'],
  ['activeUsers7d', 'Active, last 7 days'],
  ['prayerLogs', 'Prayer logs'],
  ['feedbackNew', 'New feedback'],
  ['feedbackTotal', 'All feedback'],
  ['listeningMinutes', 'Listening minutes'],
];

const SERIES = [
  ['signups', 'Sign-ups'],
  ['activeUsers', 'Active users'],
  ['prayerLogs', 'Prayer logs'],
  ['feedback', 'Feedback'],
];

function BarChart({ title, series, field }) {
  const heights = barHeights(series.map((d) => d[field]));
  const total = seriesTotal(series, field);
  const first = series[0]?.date;
  const last = series[series.length - 1]?.date;
  return (
    <figure style={{ margin: 0 }}>
      <figcaption className="row row--between small">
        <span className="strong">{title}</span>
        <span className="muted">{total} total</span>
      </figcaption>
      <div className="bars" role="img" aria-label={`${title}: ${total} over ${series.length} days`}>
        {heights.map((h, i) => (
          <span
            key={series[i].date}
            className="bars__bar"
            data-zero={h === 0}
            style={{ '--h': h }}
            title={`${series[i].date}: ${series[i][field]}`}
          />
        ))}
      </div>
      <div className="bars__axis" aria-hidden="true">
        <span>{first ? formatReleaseDate(first) : ''}</span>
        <span>{last ? formatReleaseDate(last) : ''}</span>
      </div>
    </figure>
  );
}

function Stats() {
  const [days, setDays] = useState(30);
  const stats = useAsync(() => admin.stats(days), [days]);
  return (
    <Card title="Overview" aside="Aggregates only, UTC days">
      <div className="row" role="group" aria-label="Range">
        {ADMIN_RANGES.map((d) => (
          <button key={d} type="button" className="chip chip--btn" aria-pressed={days === d} onClick={() => setDays(d)}>
            {d} days
          </button>
        ))}
      </div>
      {stats.loading && <LoadingBlocks heights={[90, 120]} label="Loading stats" />}
      {stats.error && <ErrorState error={stats.error} onRetry={stats.reload} />}
      {stats.data && (
        <div className="stack">
          <div className="stat-grid">
            {TOTALS.map(([key, label]) => (
              <div key={key} className="stat-tile">
                <div className="stat-tile__value">{Number(stats.data.totals?.[key] ?? 0).toLocaleString('en-IN')}</div>
                <div className="stat-tile__label">{label}</div>
              </div>
            ))}
          </div>
          {SERIES.map(([field, title]) => (
            <BarChart key={field} title={title} series={stats.data.series || []} field={field} />
          ))}
          <a className="btn" href={ANALYTICS_URL} target="_blank" rel="noopener noreferrer">
            Website traffic (Vercel Analytics) <Icon name="external" size={16} />
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        </div>
      )}
    </Card>
  );
}

function Inbox() {
  const toast = useToast();
  const [status, setStatus] = useState('new');
  const [busyId, setBusyId] = useState(null);
  const list = useAsync(() => admin.listFeedback({ status }), [status]);

  const mark = async (item, next) => {
    setBusyId(item.id);
    const before = list.data;
    // optimistic: drop it from a filtered list, or update its status in "All"
    list.setData((rows) => (status
      ? rows.filter((r) => r.id !== item.id)
      : rows.map((r) => (r.id === item.id ? { ...r, status: next } : r))));
    try {
      await admin.setFeedbackStatus(item.id, next);
    } catch (err) {
      list.setData(before);
      if (!err.auth) toast.show(`Not saved: ${err.message}`);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Card title="Feedback inbox">
      <div className="row row--wrap" role="group" aria-label="Filter by status">
        {FEEDBACK_STATUSES.map((s) => (
          <button key={s.label} type="button" className="chip chip--btn" aria-pressed={status === s.id} onClick={() => setStatus(s.id)}>
            {s.label}
          </button>
        ))}
      </div>
      {list.loading && <LoadingBlocks heights={[80, 80]} label="Loading feedback" />}
      {list.error && <ErrorState error={list.error} onRetry={list.reload} />}
      {list.data && list.data.length === 0 && <EmptyState icon="check" title="Nothing here" />}
      {list.data && list.data.length > 0 && (
        <ul className="list" aria-label="Feedback">
          {list.data.map((f) => (
            <li key={f.id} className="feedback-item">
              <div className="row row--between">
                <span className="chip">{f.category}</span>
                <span className="feedback-item__meta">{f.status}</span>
              </div>
              {/* plain text rendering: React escapes it */}
              <div className="feedback-item__message">{f.message}</div>
              <div className="feedback-item__meta">
                {new Date(f.createdAt).toLocaleString('en-GB')} · v{f.appVersion || '?'} · {f.device || 'device not given'}
                {f.username ? ` · @${f.username}` : ''}
              </div>
              <div className="row">
                {f.status !== 'reviewed' && (
                  <button type="button" className="btn btn--sm" disabled={busyId === f.id} onClick={() => mark(f, 'reviewed')}>Mark reviewed</button>
                )}
                {f.status !== 'resolved' && (
                  <button type="button" className="btn btn--sm" disabled={busyId === f.id} onClick={() => mark(f, 'resolved')}>Mark resolved</button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export default function Admin() {
  const check = useAsync(() => admin.amIAdmin(), []);
  // The route title stays "Not found" for everyone else.
  useEffect(() => {
    if (check.data === true) document.title = 'Admin · Zikr & Namaz';
  }, [check.data]);
  if (check.loading) return <LoadingBlocks heights={[60, 200]} />;
  // Anyone who is not an admin (or if the check fails) sees the normal 404.
  if (check.error || !check.data) return <NotFound />;
  return (
    <>
      <PageHead title="Admin" sub="Only visible to you" />
      <div className="stack">
        <Stats />
        <Inbox />
      </div>
    </>
  );
}
