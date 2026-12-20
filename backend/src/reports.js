import { pool } from './db.js';

export async function libraryReport() {
  const { rows } = await pool.query(`WITH hours AS (
      SELECT generate_series(date_trunc('hour', now()) - interval '23 hours', date_trunc('hour', now()), interval '1 hour') AS hour
    ), bounds AS (SELECT min(hour) AS since FROM hours), observations AS (
      SELECT l.seat_id, l.state, l.changed_at, l.change_id FROM seat_state_history l CROSS JOIN bounds
      WHERE l.changed_at >= bounds.since
      UNION ALL
      SELECT s.seat_id, latest.state, bounds.since, latest.change_id FROM seats s CROSS JOIN bounds
      CROSS JOIN LATERAL (
        SELECT state, change_id FROM seat_state_history WHERE seat_id = s.seat_id AND changed_at < bounds.since
        ORDER BY changed_at DESC, change_id DESC LIMIT 1
      ) latest
    ), intervals AS (
      SELECT state, changed_at AS start_at,
        lead(changed_at, 1, now()) OVER (PARTITION BY seat_id ORDER BY changed_at, change_id) AS end_at
      FROM observations
    ), seat_seconds AS (
      SELECT h.hour, i.state, EXTRACT(EPOCH FROM LEAST(i.end_at, h.hour + interval '1 hour') - GREATEST(i.start_at, h.hour)) AS seconds
      FROM hours h JOIN intervals i ON i.start_at < h.hour + interval '1 hour' AND i.end_at > h.hour
      WHERE i.state IN ('FREE','OCCUPIED','ITEMS') AND i.end_at > i.start_at
    ), occupancy AS (
      SELECT hour, 100 * COALESCE(sum(seconds) FILTER (WHERE state = 'OCCUPIED'), 0) / NULLIF(sum(seconds), 0) AS pct
      FROM seat_seconds GROUP BY hour
    ), noise AS (
      SELECT date_trunc('hour', ts) AS hour, avg(noise_db)::numeric AS avg_noise
      FROM env_readings WHERE ts >= (SELECT since FROM bounds) GROUP BY 1
    ), swipes AS (
      SELECT g.*, lag(direction) OVER (PARTITION BY user_id ORDER BY ts, gate_log_id) AS previous
      FROM gate_logs g WHERE granted AND user_id IS NOT NULL AND ts >= (SELECT since FROM bounds)
    ), traffic AS (
      SELECT date_trunc('hour', s.ts) AS hour, count(*) FILTER (WHERE s.direction = 'IN')::integer AS gate_in,
        count(*) FILTER (WHERE s.direction = 'OUT')::integer AS gate_out
      FROM swipes s
      WHERE s.direction <> COALESCE(s.previous, (
        SELECT direction FROM gate_logs WHERE user_id = s.user_id AND granted AND ts < (SELECT since FROM bounds)
        ORDER BY ts DESC, gate_log_id DESC LIMIT 1
      ), 'OUT') GROUP BY 1
    ) SELECT h.hour, round(o.pct, 1)::float AS occupancy_pct, round(n.avg_noise, 1)::float AS noise_db,
      COALESCE(t.gate_in, 0) AS gate_in, COALESCE(t.gate_out, 0) AS gate_out
    FROM hours h LEFT JOIN occupancy o USING (hour) LEFT JOIN noise n USING (hour)
    LEFT JOIN traffic t USING (hour) ORDER BY h.hour`);
  return rows;
}

export async function reportCsv() {
  const rows = await libraryReport();
  return '\uFEFFGiờ (UTC),Lấp đầy (%),Tiếng ồn (dB),Lượt vào,Lượt ra\r\n' + rows.map((row) => [
    row.hour.toISOString(), row.occupancy_pct ?? '', row.noise_db ?? '', row.gate_in, row.gate_out
  ].join(',')).join('\r\n') + '\r\n';
}
