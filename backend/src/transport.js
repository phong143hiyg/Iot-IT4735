import mqtt from 'mqtt';
import { pool, transaction } from './db.js';
import { getSeats, recordDeviceStatus, recordSeatSensor, recordSwipe } from './engine.js';
import { envMaxGapMs, inSeconds, policy } from './policy.js';

const subscriptions = ['lib/+/+/+/state', 'lib/+/env', 'lib/gate/+/swipe', 'lib/dev/+/status'];
const colors = { FREE: 'GREEN', OCCUPIED: 'RED', ITEMS: 'ORANGE_BLINK', DISABLED: 'PURPLE', OFFLINE: 'OFF' };
const states = new Set(['PRESENT', 'PRESENT_LOW', 'ABSENT', 'ABSENT_ITEM', 'NEARBY']);
export const validCardUid = (value) => typeof value === 'string' && /^(?:[0-9A-F]{8}|[0-9A-F]{14}|[0-9A-F]{20})$/.test(value);

function deviceTime(ts) {
  return Number.isInteger(ts) && ts >= 1700000000 && ts * 1000 <= Date.now() + 5000 ? new Date(ts * 1000) : null;
}

function numberOrNull(value, min, max) {
  return Number.isFinite(value) && value >= min && value <= max ? value : null;
}

export async function getZones() {
  return (await pool.query(`SELECT z.zone_id, z.name, z.noise_alert, e.ts, e.temp, e.hum, e.lux, e.noise_db,
    (COALESCE(e.lux < $1, false) AND e.ts >= $2) AS low_light,
    (SELECT count(*)::integer FROM seats s WHERE s.zone_id = z.zone_id AND s.state = 'FREE') AS free_seats
    FROM zones z LEFT JOIN LATERAL (SELECT * FROM env_readings WHERE zone_id = z.zone_id ORDER BY ts DESC LIMIT 1) e
      ON true ORDER BY z.zone_id`, [policy.low_light_lux, new Date(Date.now() - envMaxGapMs)])).rows;
}

async function recordEnvironment(zone, data, at) {
  const values = [numberOrNull(data.temp, -50, 150), numberOrNull(data.hum, 0, 100),
    numberOrNull(data.lux, 0, 1000000), numberOrNull(data.noise_db, 0, 180)];
  return transaction(async (db) => {
    const { rows: [row] } = await db.query('SELECT * FROM zones WHERE zone_id = $1 FOR UPDATE', [zone]);
    if (!row || row.latest_env_at >= at) return false;
    await db.query(`INSERT INTO env_readings (zone_id, ts, temp, hum, lux, noise_db)
      VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`, [zone, at, ...values]);
    const high = values[3] !== null && values[3] > policy.noise_db;
    const continued = high && row.noise_since && Number(at) - Number(row.latest_env_at) <= envMaxGapMs;
    await db.query(`UPDATE zones SET latest_env_at = $2, noise_since = $3,
      noise_alert = $4 WHERE zone_id = $1`, [zone, at, high ? (continued ? row.noise_since : at) : null,
      Boolean(continued && row.noise_alert)]);
    return true;
  });
}

export async function processNoise() {
  const maxAge = new Date(Date.now() - envMaxGapMs);
  const threshold = inSeconds(-policy.noise_s);
  const { rowCount } = await pool.query(`UPDATE zones SET noise_alert =
    (COALESCE(noise_since <= $1, false) AND COALESCE(latest_env_at >= $2, false))
    WHERE noise_alert <> (COALESCE(noise_since <= $1, false) AND COALESCE(latest_env_at >= $2, false))`, [threshold, maxAge]);
  return rowCount > 0;
}

export function connectTransport(io) {
  const client = mqtt.connect(process.env.MQTT_URL, {
    username: process.env.MQTT_USER, password: process.env.MQTT_PASSWORD, clientId: 'smart-library-api',
    clean: true, reconnectPeriod: 2000, connectTimeout: 5000, resubscribe: false
  });
  const pendingByTopic = new Map();
  const gateCounts = new Map();
  let flushing = null;
  let requested = false;

  async function publishGateCounts() {
    const { rows } = await pool.query(`SELECT gate_id, (SELECT count(*)::integer FROM seats s
      WHERE s.zone_id = devices.zone_id AND s.state = 'FREE') AS free_seats
      FROM devices WHERE gate_id IS NOT NULL`);
    for (const row of rows) {
      if (!client.connected) return;
      if (gateCounts.get(row.gate_id) === row.free_seats) continue;
      await client.publishAsync(`lib/gate/${row.gate_id}/resp`, JSON.stringify({ free_seats: row.free_seats }),
        { qos: 1, retain: true });
      gateCounts.set(row.gate_id, row.free_seats);
    }
  }

  // Version checks keep a new database state pending if it changes while the broker acknowledges the previous LED.
  function flushLeds() {
    requested = true;
    if (!client.connected || flushing) return flushing;
    flushing = (async () => {
      while (client.connected && requested) {
        requested = false;
        const { rows } = await pool.query(`SELECT seat_id, zone_id, table_code, seat_code, state, version
          FROM seats WHERE led_pending ORDER BY seat_id LIMIT 100`);
        for (const row of rows) {
          if (!client.connected) return;
          await client.publishAsync(`lib/${row.zone_id}/${row.table_code}/${row.seat_code}/cmd`,
            JSON.stringify({ led: colors[row.state] }), { qos: 1, retain: true });
          await pool.query('UPDATE seats SET led_pending = false WHERE seat_id = $1 AND version = $2',
            [row.seat_id, row.version]);
        }
        if (rows.length === 100) requested = true;
        await publishGateCounts();
      }
    })().catch((error) => console.error('[MQTT] Synchronisation failed:', error.message))
      .finally(() => { flushing = null; });
    return flushing;
  }

  async function seatChanged(ids) {
    if (!ids.length) return;
    for (const seat of await getSeats(ids)) io.to('library').emit('seat:updated', seat);
    flushLeds();
  }

  async function handleMessage(topic, payload, packet) {
    if (payload.length > 1024) return;
    let data;
    try { data = JSON.parse(payload); } catch { return; }
    if (!data || typeof data !== 'object' || Array.isArray(data)) return;
    let match = /^lib\/([\w-]+)\/([\w-]+)\/([\w-]+)\/state$/.exec(topic);
    const at = deviceTime(data.ts);
    if (match) {
      if (packet.retain || !at || !states.has(data.state)) return;
      const distance = numberOrNull(data.dist_cm, 0, 65535);
      const rssi = numberOrNull(data.rssi, -127, -1);
      const seatId = await recordSeatSensor(match[1], match[2], match[3], {
        presence: data.state, at, rssi: rssi === null ? null : Math.trunc(rssi),
        distance: distance === null ? null : Math.trunc(distance)
      });
      if (seatId) await seatChanged([seatId]);
      return;
    }

    match = /^lib\/([\w-]+)\/env$/.exec(topic);
    if (match) {
      if (!packet.retain && at && await recordEnvironment(match[1], data, at)) io.to('library').emit('zones:updated', await getZones());
      return;
    }

    match = /^lib\/gate\/([\w-]+)\/swipe$/.exec(topic);
    if (match) {
      const uid = typeof data.card_uid === 'string' ? data.card_uid.toUpperCase() : null;
      if (packet.retain || !validCardUid(uid) || !['IN', 'OUT'].includes(data.direction)) return;
      const key = at ? `${match[1]}:${uid}:${data.direction}:${data.ts}` : null;
      const result = await recordSwipe(match[1], uid, data.direction, at ?? new Date(), key);
      if (result && client.connected) {
        client.publish(`lib/gate/${match[1]}/resp`, JSON.stringify(result), { qos: 1 });
      }
      if (result) io.to('staff').emit('gate:swipe', { gate_id: match[1], direction: data.direction, granted: result.granted });
      return;
    }

    match = /^lib\/dev\/([\w-]+)\/status$/.exec(topic);
    if (match && ['online', 'offline'].includes(data.status)) {
      const { device, seatIds } = await recordDeviceStatus(match[1], data.status,
        typeof data.fw_version === 'string' ? data.fw_version.slice(0, 40) : null);
      if (device) io.to('staff').emit('device:updated', device);
      await seatChanged(seatIds);
    }
  }

  client.on('connect', () => {
    console.log('[MQTT] Connected');
    gateCounts.clear();
    client.subscribe(subscriptions, { qos: 1 }, (error) => {
      if (error) console.error('[MQTT] Could not subscribe:', error.message);
    });
    pool.query('UPDATE seats SET led_pending = true').then(flushLeds)
      .catch((error) => console.error('[MQTT] Could not synchronise LED state:', error.message));
  });
  client.on('error', (error) => console.error('[MQTT]', error.message));
  client.on('message', (topic, data, packet) => {
    const key = topic.endsWith('/state') || topic.endsWith('/status') ? 'seat-status' : topic;
    const task = (pendingByTopic.get(key) ?? Promise.resolve()).then(() => handleMessage(topic, data, packet))
      .catch((error) => console.error(`[MQTT ${topic}]`, error.message))
      .finally(() => { if (pendingByTopic.get(key) === task) pendingByTopic.delete(key); });
    pendingByTopic.set(key, task);
  });

  return { client, seatChanged, flushLeds };
}
