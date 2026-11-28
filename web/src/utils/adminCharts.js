/**
 * Bar heights (0..100) for a simple CSS bar chart. The tallest bar is 100;
 * a non-zero value never rounds down to an invisible bar.
 * @param {number[]} values
 * @returns {number[]}
 */
export function barHeights(values) {
  const nums = (values || []).map((v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : 0));
  const max = Math.max(0, ...nums);
  if (max === 0) return nums.map(() => 0);
  return nums.map((v) => (v === 0 ? 0 : Math.max(4, Math.round((v / max) * 100))));
}

/** Sum of one numeric field across the per-day series. */
export function seriesTotal(series, key) {
  return (series || []).reduce((n, d) => n + (Number(d?.[key]) || 0), 0);
}

export const ADMIN_RANGES = [7, 30, 90];

export const FEEDBACK_STATUSES = [
  { id: null, label: 'All' },
  { id: 'new', label: 'New' },
  { id: 'reviewed', label: 'Reviewed' },
  { id: 'resolved', label: 'Resolved' },
];
