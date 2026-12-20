import { appendFileSync } from 'node:fs';
import mqtt from 'mqtt';

const topics = ['lib/dev/+/status', 'lib/A2/T05/+/state', 'lib/A2/env', 'lib/gate/G01/swipe', 'lib/gate/G01/resp'];
const durationSeconds = Number(process.env.CAPTURE_SECONDS ?? 604800);
if (!Number.isSafeInteger(durationSeconds) || durationSeconds <= 0) throw new Error('CAPTURE_SECONDS must be a positive integer');
const startedAt = new Date();
const filename = `/evidence/mqtt-${startedAt.toISOString().replace(/[:.]/g, '-')}.jsonl`;

function record(fields) {
  appendFileSync(filename, `${JSON.stringify({ received_at: new Date().toISOString(), ...fields })}\n`);
}

record({ event: 'capture_started', duration_s: durationSeconds });
console.log(`Recording MQTT evidence in ${filename}`);

const client = mqtt.connect(process.env.MQTT_URL, {
  clientId: 'library-experiment-observer', username: process.env.MQTT_USER, password: process.env.MQTT_PASSWORD,
  resubscribe: false, reconnectPeriod: 2000
});

client.on('connect', () => {
  record({ event: 'broker_connected' });
  client.subscribe(topics, { qos: 1 });
});
client.on('offline', () => record({ event: 'broker_offline' }));
client.on('error', (error) => record({ event: 'broker_error', reason: error.code ?? 'unknown' }));

client.on('message', (topic, payload, packet) => {
  let body;
  try { body = JSON.parse(payload); } catch { return; }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return;

  if (topic.endsWith('/swipe')) body = { ts: body.ts, direction: body.direction };
  else if (topic.endsWith('/resp')) body = { granted: body.granted, free_seats: body.free_seats };
  record({ topic, qos: packet.qos, retained: packet.retain, duplicate: packet.dup, body });
});

let stopping = false;
async function stop(reason) {
  if (stopping) return;
  stopping = true;
  clearTimeout(deadline);
  record({ event: 'capture_stopped', reason });
  await client.endAsync(true);
}

const deadline = setTimeout(() => void stop('duration_reached'), durationSeconds * 1000);
process.on('SIGTERM', () => void stop('SIGTERM'));
process.on('SIGINT', () => void stop('SIGINT'));
