import express from 'express';
import { DeviceLink } from './link.js';
import { VirtualSeat, ledCommands, stages } from './seat.js';

const seats = Object.fromEntries(['S01', 'S02'].map((id) => [id, new VirtualSeat(id)]));
const configTopic = 'lib/dev/esp32s3-t05/config';
const gateResponse = 'lib/gate/G01/resp';
const gateCards = [
  { uid: 'A2010001', label: 'SV001' }, { uid: 'A2010002', label: 'SV002' },
  { uid: 'D0D00001', label: 'Thẻ chưa đăng ký' }
];
let fast = process.env.SIM_FAST_MODE !== 'false';
let radarMax = 75;
let heartbeatOverride = null;
let lastEnvironmentAt = 0;
let sampleEnvironment = true;

const zone = { temp: 24.5, hum: 68.2, lux: 380, noise_db: 42, sht31: true, bh1750: true, inmp441: true };
const gate = { direction: 'IN', rc522: true, ssd1306: true, buzzer: true, leds: true, free: null,
  pendingSince: null, lastSwipe: null, lastResult: null, feedbackUntil: 0, beep: null, beepId: 0 };

const integer = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
const number = (value, min, max) => Number.isFinite(value) && value >= min && value <= max;
const stableTime = () => fast ? 2000 : 10000;
const heartbeat = () => heartbeatOverride ?? (fast ? 5000 : 30000);
const environmentTime = () => fast ? 8000 : 60000;
const stamp = () => Math.floor(Date.now() / 1000);

const seatLink = new DeviceLink({
  id: 'esp32s3-t05', username: 'seat_node_01', password: 'a2-sim-seat',
  topics: [...Object.values(seats).map((seat) => `${seat.topic}/cmd`), configTopic],
  receive(topic, data) {
    if (topic === configTopic) {
      for (const [field, id] of [['fsr_s01', 'S01'], ['fsr_s02', 'S02']]) {
        if (integer(data[field], 0, 4095)) seats[id].threshold = data[field];
      }
      if (integer(data.radar_max_cm, 1, 600)) radarMax = data.radar_max_cm;
      if (integer(data.heartbeat_s, 1, 3600)) heartbeatOverride = data.heartbeat_s * 1000;
    } else if (ledCommands.has(data.led)) {
      const seat = seats[topic.split('/')[3]];
      if (seat) seat.led = data.led;
    }
  },
  handleOnline() { sampleEnvironment = true; }
});

const gateLink = new DeviceLink({
  id: 'esp32s3-g01', username: 'gate_node_01', password: 'a2-sim-gate', topics: [gateResponse],
  receive(topic, data, packet) {
    if (integer(data.free_seats, 0, 10000)) gate.free = data.free_seats;
    if (!packet.retain && typeof data.granted === 'boolean') {
      feedback(data.granted, data.message || (data.granted ? 'Thẻ hợp lệ' : 'Thẻ bị từ chối'), Boolean(gate.pendingSince));
    }
  }
});

function feedback(granted, message, sound = true) {
  gate.pendingSince = null;
  gate.lastResult = { granted, message, at: Date.now() };
  gate.feedbackUntil = Date.now() + 1800;
  if (sound && gate.buzzer) gate.beep = { id: ++gate.beepId, duration: granted ? 100 : 250, at: Date.now() };
}

function resetGate() {
  Object.assign(gate, { direction: 'IN', free: null, pendingSince: null, lastSwipe: null,
    lastResult: null, feedbackUntil: 0, beep: null });
}

function publishEnvironment(now) {
  const ts = Math.floor(now / 1000);
  if (ts === Math.floor(lastEnvironmentAt / 1000)) return;
  if (seatLink.report('lib/A2/env', {
    ts, temp: zone.sht31 ? zone.temp : null,
    hum: zone.sht31 ? zone.hum : null, lux: zone.bh1750 ? zone.lux : null,
    noise_db: zone.inmp441 ? zone.noise_db : null
  })) {
    lastEnvironmentAt = now;
    sampleEnvironment = false;
  }
}

function currentState() {
  const now = Date.now();
  const visible = now < gate.feedbackUntil;
  const message = visible ? gate.lastResult.message : gate.pendingSince ? 'Đang kiểm tra thẻ…' :
    (gateLink.connected ? 'Mời quẹt thẻ' : 'Đang chờ kết nối');
  return { fast, stableMs: stableTime(), radarMax, heartbeatMs: heartbeat(), environmentMs: environmentTime(),
    seatBoard: seatLink.snapshot(), seats: Object.values(seats).map((seat) => seat.snapshot(seatLink, now, stableTime())),
    zone: { ...zone, sentAt: lastEnvironmentAt || null }, cards: gateCards,
    gate: { ...gateLink.snapshot(), direction: gate.direction, rc522: gate.rc522, ssd1306: gate.ssd1306,
      buzzer: gate.buzzer, leds: gate.leds, free: gate.free, pending: Boolean(gate.pendingSince),
      lastSwipe: gate.lastSwipe, lastResult: gate.lastResult, beep: gate.beep,
      led: gate.leds && visible && gateLink.power ? (gate.lastResult.granted ? 'GREEN' : 'RED') : 'OFF',
      message: gate.ssd1306 && gateLink.power ? message : null }
  };
}

const sensorBounds = { adc: [0, 4095], moveCm: [0, 600], stillCm: [0, 600], moveEnergy: [0, 100], stillEnergy: [0, 100] };
const zoneBounds = { temp: [-40, 85], hum: [0, 100], lux: [0, 65535], noise_db: [0, 120] };

function changeInputs(target, values, bounds, switches, validate) {
  if (!values || Array.isArray(values) || typeof values !== 'object' || !Object.keys(values).length) return false;
  for (const [key, value] of Object.entries(values)) {
    if (switches.includes(key) ? typeof value !== 'boolean' :
        !Object.hasOwn(bounds, key) || !validate(value, ...bounds[key])) return false;
  }
  Object.assign(target, values);
  return true;
}

function operate(body) {
  const { action, value, id, target, field, inputs } = body ?? {};
  const seat = Object.hasOwn(seats, id) ? seats[id] : null;
  switch (action) {
    case 'preset':
      if (!seat || !Object.hasOwn(stages, value)) return 'Kịch bản ghế không hợp lệ.';
      Object.assign(seat.inputs, stages[value]);
      break;
    case 'seat-inputs':
      if (!seat || !changeInputs(seat.inputs, inputs, sensorBounds, ['fsr', 'radar', 'strip'], integer)) {
        return 'Thông số radar hoặc FSR không hợp lệ.';
      }
      break;
    case 'zone-inputs':
      if (!changeInputs(zone, inputs, zoneBounds, ['sht31', 'bh1750', 'inmp441'], number)) return 'Thông số môi trường không hợp lệ.';
      break;
    case 'zone-sample':
      if (!seatLink.connected) return 'Board #1 đang mất kết nối.';
      sampleEnvironment = true;
      publishEnvironment(Date.now());
      break;
    case 'board': {
      const link = target === 'seat' ? seatLink : target === 'gate' ? gateLink : null;
      if (!link || !['power', 'wifi'].includes(field) || typeof value !== 'boolean') return 'Thao tác nguồn hoặc Wi-Fi không hợp lệ.';
      const wasPowered = link.power;
      link.set(field, value);
      if (field === 'power' && wasPowered && !value) {
        if (link === seatLink) {
          for (const item of Object.values(seats)) item.reset();
          radarMax = 75;
          heartbeatOverride = null;
        } else resetGate();
      }
      break;
    }
    case 'gate-inputs':
      if (!changeInputs(gate, inputs, {}, ['rc522', 'ssd1306', 'buzzer', 'leds'], number)) return 'Linh kiện cổng không hợp lệ.';
      break;
    case 'gate-direction':
      if (!gateLink.power) return 'Board #2 đang tắt nguồn.';
      gate.direction = gate.direction === 'IN' ? 'OUT' : 'IN';
      break;
    case 'gate-swipe': {
      if (!gateLink.power || !gate.rc522) return 'Board #2 hoặc đầu đọc RC522 đang tắt.';
      if (gate.pendingSince) return 'Đang chờ kết quả của lượt quẹt trước.';
      if (typeof value !== 'string' || !/^(?:[0-9a-f]{8}|[0-9a-f]{14}|[0-9a-f]{20})$/i.test(value)) return 'UID phải có 4, 7 hoặc 10 byte ở dạng hex.';
      const uid = value.toUpperCase();
      const now = Date.now();
      if (gate.lastSwipe?.uid === uid && now - gate.lastSwipe.at < 750) return 'Hãy nhấc thẻ ra rồi quẹt lại.';
      const canReply = gateLink.connected && !gateLink.queue.length;
      if (!gateLink.enqueue('lib/gate/G01/swipe', { ts: stamp(), card_uid: uid, direction: gate.direction })) return 'Hàng đợi đã đầy.';
      gate.lastSwipe = { uid, direction: gate.direction, at: now };
      if (canReply) {
        gate.feedbackUntil = 0;
        gate.pendingSince = now;
      } else feedback(false, gateLink.connected ? 'Đang gửi các lượt quẹt chờ' : 'Mất mạng · đã lưu lượt quẹt');
      break;
    }
    case 'speed':
      if (typeof value !== 'boolean') return 'Chế độ thời gian không hợp lệ.';
      fast = value;
      break;
    default: return 'Thao tác mô phỏng không hợp lệ.';
  }
  return null;
}

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '4kb' }));
app.get('/sim-api/state', (_req, res) => res.set('Cache-Control', 'no-store').json(currentState()));
app.post('/sim-api/action', (req, res) => {
  if (!req.is('application/json')) return res.status(415).json({ error: 'Cần dữ liệu JSON.' });
  if (req.get('origin') && req.get('origin') !== `http://${req.get('host')}`) return res.status(403).json({ error: 'Sai nguồn yêu cầu.' });
  const error = operate(req.body);
  return error ? res.status(400).json({ error }) : res.json(currentState());
});

const clock = setInterval(() => {
  const now = Date.now();
  if (seatLink.power) {
    for (const seat of Object.values(seats)) {
      seat.sample(now, stableTime(), radarMax);
      seat.send(seatLink, now, heartbeat());
    }
    if (seatLink.connected && (sampleEnvironment || now - lastEnvironmentAt >= environmentTime())) publishEnvironment(now);
  }
  if (gate.pendingSince && now - gate.pendingSince >= 1500) feedback(false, 'Máy chủ chưa phản hồi');
}, 200);

seatLink.connect();
gateLink.connect();
const server = app.listen(3001, '0.0.0.0');
function close() {
  clearInterval(clock);
  seatLink.disconnect();
  gateLink.disconnect();
  server.close();
}
process.once('SIGINT', close);
process.once('SIGTERM', close);
