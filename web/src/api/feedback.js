import { rpc, db } from './client.js';

// ----------------------------------------------------------------- feedback
export const feedback = {
  /**
   * Saves the feedback (validated + rate limited on the server), then asks the
   * notify-feedback Edge Function to email the owner. The email is best effort:
   * the feedback is saved even if that call fails.
   * @returns {Promise<string>} feedback id
   */
  async submit({ category, message, appVersion, device }) {
    const id = await rpc('submit_feedback', {
      p_category: category,
      p_message: message,
      p_app_version: appVersion ?? null,
      p_device: device ?? null,
    });
    try {
      await db().functions.invoke('notify-feedback', { body: { id } });
    } catch {
      /* best effort: the feedback is already saved */
    }
    return id;
  },
  /** ISO timestamp when the next feedback is allowed, or null. */
  async cooldown() {
    return rpc('my_feedback_cooldown');
  },
};

// -------------------------------------------------------------------- admin
// UI hint only: every admin RPC checks the caller on the server.
export const admin = {
  async amIAdmin() {
    return Boolean(await rpc('am_i_admin'));
  },
  /** { days, from, to, totals: {...}, series: [{ date, signups, activeUsers, prayerLogs, feedback }] } */
  async stats(days = 30) {
    return rpc('admin_stats', { p_days: days });
  },
  /** [{ id, category, message, appVersion, device, status, createdAt, username }] */
  async listFeedback({ status = null, limit = 50, offset = 0 } = {}) {
    return (await rpc('admin_list_feedback', { p_status: status, p_limit: limit, p_offset: offset })) || [];
  },
  async setFeedbackStatus(id, status) {
    return rpc('admin_set_feedback_status', { p_id: id, p_status: status });
  },
};
