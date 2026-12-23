import { pool } from './db.js';

export async function listAlerts(userId) {
  const { rows } = await pool.query(`SELECT notification_id, message, created_at, read_at FROM notifications
    WHERE user_id = $1 AND event_key LIKE 'noise:%' ORDER BY notification_id DESC LIMIT 50`, [userId]);
  return rows;
}

export async function markAlertsRead(userId) {
  await pool.query(`UPDATE notifications SET read_at = now()
    WHERE user_id = $1 AND read_at IS NULL AND event_key LIKE 'noise:%'`, [userId]);
}
