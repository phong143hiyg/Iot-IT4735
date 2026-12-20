import { pool, transaction } from './db.js';
import { sensorMaxAgeMs } from './policy.js';

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function first(db, sql, values = []) {
  return (await db.query(sql, values)).rows[0];
}

const statesByPresence = { ABSENT: 'FREE', NEARBY: 'FREE', ABSENT_ITEM: 'ITEMS', PRESENT: 'OCCUPIED', PRESENT_LOW: 'FREE' };

function observedState(device, presence, sampledAt) {
  if (device.status !== 'online' || !sampledAt ||
      Number(sampledAt) < Math.floor(Number(device.status_at) / 1000) * 1000 ||
      Date.now() - Number(sampledAt) > sensorMaxAgeMs) return 'OFFLINE';
  return statesByPresence[presence] ?? 'OFFLINE';
}

export const getSeats = async (ids = null) => (await pool.query(`SELECT seat_id, zone_id, table_code, seat_code, device_id,
  pos_x, pos_y, has_power, state, presence, sensor_at, rssi, distance_cm, items_left
  FROM seats WHERE ($1::text[] IS NULL OR seat_id = ANY($1)) ORDER BY zone_id, table_code, seat_code`, [ids])).rows;

export async function setAvailability(seatId, available) {
  return transaction(async (db) => {
    const device = await first(db, `SELECT d.status, d.status_at FROM devices d JOIN seats s USING (device_id)
      WHERE s.seat_id = $1 FOR UPDATE OF d`, [seatId]);
    if (!device) throw new HttpError(404, 'Không tìm thấy ghế');
    const seat = await first(db, 'SELECT * FROM seats WHERE seat_id = $1 FOR UPDATE', [seatId]);
    if (!available && seat.state === 'OCCUPIED') throw new HttpError(409, 'Ghế đang có người');
    const state = available ? observedState(device, seat.presence, seat.sensor_at) : 'DISABLED';
    await db.query(`UPDATE seats SET state = $2, state_at = clock_timestamp(), version = version + 1, led_pending = true
      WHERE seat_id = $1 AND state <> $2`, [seatId, state]);
  });
}

export async function recordSeatSensor(zone, table, code, reading) {
  return transaction(async (db) => {
    const device = await first(db, `SELECT d.device_id, d.status, d.status_at FROM devices d JOIN seats s USING (device_id)
      WHERE s.zone_id = $1 AND s.table_code = $2 AND s.seat_code = $3 FOR UPDATE OF d`, [zone, table, code]);
    if (!device) return null;
    const observed = observedState(device, reading.presence, reading.at);
    if (observed === 'OFFLINE') return null;
    const seat = await first(db, `UPDATE seats SET presence = $4, sensor_at = $5, sensor_received_at = now(),
      rssi = $6, distance_cm = $7, items_left = ($8 = 'ITEMS'),
      version = version + (state NOT IN ('DISABLED', $8))::integer,
      led_pending = led_pending OR state NOT IN ('DISABLED', $8),
      state_at = CASE WHEN state NOT IN ('DISABLED', $8) THEN clock_timestamp() ELSE state_at END,
      state = CASE WHEN state = 'DISABLED' THEN state ELSE $8 END
      WHERE zone_id = $1 AND table_code = $2 AND seat_code = $3 AND (sensor_at IS NULL OR sensor_at < $5)
      RETURNING seat_id`, [zone, table, code, reading.presence, reading.at, reading.rssi, reading.distance, observed]);
    if (seat && reading.rssi != null) await db.query('UPDATE devices SET rssi = $2, last_seen = now() WHERE device_id = $1',
      [device.device_id, reading.rssi]);
    return seat?.seat_id ?? null;
  });
}

export async function recordDeviceStatus(deviceId, status, firmware) {
  return transaction(async (db) => {
    const device = await first(db, `UPDATE devices SET status = $2, last_seen = now(),
      status_at = CASE WHEN status <> $2 THEN clock_timestamp() ELSE status_at END,
      fw_version = COALESCE($3, fw_version) WHERE device_id = $1 RETURNING *`, [deviceId, status, firmware]);
    if (device?.status !== 'offline') return { device, seatIds: [] };
    const { rows } = await db.query(`UPDATE seats SET state = 'OFFLINE', version = version + 1, led_pending = true,
      state_at = GREATEST(state_at, LEAST(clock_timestamp(), sensor_at + $2::integer * interval '1 millisecond'))
      WHERE device_id = $1 AND state NOT IN ('OFFLINE', 'DISABLED') RETURNING seat_id`, [deviceId, sensorMaxAgeMs]);
    return { device, seatIds: rows.map((row) => row.seat_id) };
  });
}

export async function expireSeatSignals() {
  const { rows } = await pool.query(`UPDATE seats SET state = 'OFFLINE', version = version + 1, led_pending = true,
    state_at = GREATEST(state_at, LEAST(clock_timestamp(), sensor_at + $2::integer * interval '1 millisecond'))
    WHERE state NOT IN ('OFFLINE', 'DISABLED') AND (sensor_at IS NULL OR sensor_at < $1)
    RETURNING seat_id`, [new Date(Date.now() - sensorMaxAgeMs), sensorMaxAgeMs]);
  return rows.map((row) => row.seat_id);
}

export async function getPresence() {
  const { rows } = await pool.query(`SELECT count(*) FILTER (WHERE direction = 'IN')::integer AS total FROM (
    SELECT DISTINCT ON (user_id) direction FROM gate_logs WHERE granted AND user_id IS NOT NULL
    ORDER BY user_id, ts DESC, gate_log_id DESC
  ) AS last_swipes`);
  return rows[0];
}

export async function recordSwipe(gateId, uid, direction, at, eventKey) {
  return transaction(async (db) => {
    const gate = await first(db, 'SELECT zone_id FROM devices WHERE gate_id = $1', [gateId]);
    if (!gate) return null;
    const user = await first(db, 'SELECT user_id FROM users WHERE card_uid = $1 FOR UPDATE', [uid]);
    const log = await first(db, `INSERT INTO gate_logs (user_id, card_uid, gate_id, direction, ts, granted, event_key)
      VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (event_key) DO NOTHING RETURNING granted`,
    [user?.user_id ?? null, uid, gateId, direction, at, Boolean(user), eventKey]);
    const granted = log?.granted ?? (await first(db, 'SELECT granted FROM gate_logs WHERE event_key = $1', [eventKey]))?.granted;
    const count = await first(db, `SELECT count(*)::integer AS total FROM seats WHERE zone_id = $1 AND state = 'FREE'`, [gate.zone_id]);
    const message = granted ? (direction === 'IN' ? 'Chao mung ban!' : 'Hen gap lai!') : 'The chua dang ky';
    return { granted: Boolean(granted), free_seats: count.total, message };
  });
}
