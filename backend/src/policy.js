import { pool } from './db.js';

const defaults = { noise_db: 55, noise_s: 180, low_light_lux: 300 };
const limits = { noise_db: 120, noise_s: 86400, low_light_lux: 65535 };
export const demo = process.env.DEMO_FAST_MODE === 'true';
export const sensorMaxAgeMs = 45000;
export const envMaxGapMs = 90000;
export const policy = { ...defaults };

export async function reloadPolicy() {
  const { rows } = await pool.query('SELECT key, value FROM settings WHERE key = ANY($1)', [Object.keys(defaults)]);
  Object.assign(policy, defaults, Object.fromEntries(rows.map(({ key, value }) => [key, value])));
  if (demo) policy.noise_s = 10;
}

export function validSetting(key, value) {
  return Object.hasOwn(defaults, key) && Number.isSafeInteger(value) && value >= 1 && value <= limits[key];
}

export const inSeconds = (seconds, from = Date.now()) => new Date(Number(from) + seconds * 1000);
