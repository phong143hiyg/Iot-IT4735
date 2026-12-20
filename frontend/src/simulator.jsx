import { useEffect, useRef, useState } from 'react';
import { Activity, ArrowUpRight, AudioLines, BookOpen, CircuitBoard, CreditCard, Gauge, LampDesk, Power,
  Radio, Thermometer, Wifi, WifiOff } from 'lucide-react';
import './simulator.css';

const scenes = [
  ['empty', 'Ghế trống'], ['bag', 'Đặt balo'], ['person', 'Ngồi xuống'],
  ['still', 'Ngồi yên'], ['nearby', 'Đứng gần'], ['distant', 'Người ở xa']
];
const names = { ABSENT: 'Trống', NEARBY: 'Có người ở gần, chưa ngồi', ABSENT_ITEM: 'Còn đồ', PRESENT: 'Có người' };
const ledNames = { OFF: 'Tắt', GREEN: 'Xanh lá', YELLOW: 'Vàng', RED: 'Đỏ', ORANGE_BLINK: 'Cam nhấp nháy', PURPLE: 'Tím' };
const radarFields = [
  ['adc', 'ADC áp lực', 0, 4095, 1], ['moveCm', 'Vật động (cm)', 0, 600, 1],
  ['moveEnergy', 'Năng lượng động', 0, 100, 1], ['stillCm', 'Vật tĩnh (cm)', 0, 600, 1],
  ['stillEnergy', 'Năng lượng tĩnh', 0, 100, 1]
];
const environmentFields = [
  ['temp', 'Nhiệt độ (°C)', -40, 85, .1], ['hum', 'Độ ẩm (%)', 0, 100, .1],
  ['lux', 'Ánh sáng (lux)', 0, 65535, 1], ['noise_db', 'Độ ồn (dB)', 0, 120, .1]
];

async function simApi(path, body, signal) {
  const response = await fetch(`/sim-api/${path}`, { signal, cache: 'no-store', ...(body && {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  }) });
  if (!response.headers.get('content-type')?.includes('application/json')) throw new Error('Không tìm thấy dịch vụ mô phỏng.');
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? 'Không gửi được lệnh.');
  return data;
}

function Switch({ label, active, disabled, onClick, children }) {
  return <button type="button" className={`sim-switch ${active ? 'is-on' : ''}`} aria-pressed={active} disabled={disabled} onClick={onClick}>
    {children}<span>{label}</span><i aria-hidden="true" />
  </button>;
}

function Controls({ title, chip, Icon, board, target, send, busy }) {
  const Net = board.wifi ? Wifi : WifiOff;
  return <header className="sim-board-head">
    <span className="sim-module-icon"><Icon size={21} /></span><div><h2>{title}</h2><p>{chip}</p></div>
    <span className={`sim-status ${board.online ? 'is-on' : ''}`}><i />{board.online ? 'MQTT online' : board.power ? 'MQTT offline' : 'Tắt nguồn'}</span>
    <div className="sim-board-switches">
      <Switch label={`Nguồn ${target === 'seat' ? '#1' : '#2'}`} active={board.power} disabled={busy}
        onClick={() => send({ action: 'board', target, field: 'power', value: !board.power })}><Power size={16} /></Switch>
      <Switch label={`Wi-Fi ${target === 'seat' ? '#1' : '#2'}`} active={board.wifi} disabled={busy || !board.power}
        onClick={() => send({ action: 'board', target, field: 'wifi', value: !board.wifi })}><Net size={16} /></Switch>
    </div>
  </header>;
}

function NumberForm({ fields, source, onSave, busy, submitLabel = 'Áp dụng' }) {
  return <form className="sim-number-form" key={fields.map(([key]) => source[key]).join(':')} onSubmit={(event) => {
    event.preventDefault();
    const entries = new FormData(event.currentTarget);
    onSave(Object.fromEntries(fields.map(([key]) => [key, Number(entries.get(key))])));
  }}>
    <div className="sim-number-fields">{fields.map(([key, label, min, max, step]) => <label key={key}>{label}
      <input type="number" name={key} min={min} max={max} step={step} defaultValue={source[key]} required />
    </label>)}</div>
    <button className="button secondary compact" disabled={busy}>{submitLabel}</button>
  </form>;
}

function SeatPanel({ seat, radarMax, send, busy }) {
  const call = (action, options) => send({ action, id: seat.id, ...options });
  return <article className="sim-seat">
    <header className="sim-seat-top"><div><h3>Ghế {seat.id}</h3><p>FSR402 · LD2410C · WS2812B</p></div></header>
    <div className="sim-ledstrip" data-color={seat.led} aria-label={`Dải LED ${seat.id}, ${ledNames[seat.led]}`}>
      <div>{Array.from({ length: 8 }, (_, i) => <i key={i} />)}</div><small>{ledNames[seat.led]}</small>
    </div>
    <div className="sim-seat-readings">
      <div><span>FSR · ADC</span><strong>{seat.median ?? '—'}</strong><small>Ngưỡng {seat.threshold}</small></div>
      <div><span>Radar · cửa đo</span><strong>{seat.stable?.dist_cm ? `${seat.stable.dist_cm} cm` : '—'}</strong><small>Giới hạn {radarMax} cm</small></div>
      <div><span>Trạng thái MQTT</span><strong data-presence={seat.stable?.state}>{names[seat.stable?.state] ?? 'Đang đo'}</strong>
        <small>{seat.remainingMs > 0 ? `Đợi ${(seat.remainingMs / 1000).toFixed(1)} s` : seat.stable?.state ?? 'Chờ mẫu ổn định'}</small></div>
    </div>
    <div className="sim-scenes" aria-label={`Kịch bản ghế ${seat.id}`}>{scenes.map(([value, title]) =>
      <button className="button secondary compact" type="button" key={value} disabled={busy}
        aria-label={`${title} ${seat.id}`} onClick={() => call('preset', { value })}>{title}</button>)}</div>
    <details className="sim-details"><summary>Đầu vào và linh kiện</summary>
      <div className="sim-toggle-row">{[['fsr', 'FSR402'], ['radar', 'LD2410C'], ['strip', 'WS2812B']].map(([key, title]) =>
        <Switch key={key} label={`${title} ${seat.id}`} active={seat.inputs[key]} disabled={busy}
          onClick={() => call('seat-inputs', { inputs: { [key]: !seat.inputs[key] } })} />)}</div>
      <NumberForm fields={radarFields} source={seat.inputs} busy={busy} onSave={(inputs) => call('seat-inputs', { inputs })} />
    </details>
  </article>;
}

function EnvironmentPanel({ zone, online, send, busy }) {
  return <section className="sim-panel sim-zone"><header className="sim-panel-head">
    <span className="sim-module-icon blue"><Thermometer size={20} /></span><div><h2>Môi trường khu A2</h2><p>SHT31 · BH1750 · INMP441</p></div>
  </header>
    <div className="sim-toggle-row">{[['sht31', 'SHT31'], ['bh1750', 'BH1750'], ['inmp441', 'INMP441']].map(([key, title]) =>
      <Switch key={key} label={title} active={zone[key]} disabled={busy}
        onClick={() => send({ action: 'zone-inputs', inputs: { [key]: !zone[key] } })} />)}</div>
    <NumberForm fields={environmentFields} source={zone} busy={busy} submitLabel="Áp dụng số đo"
      onSave={(inputs) => send({ action: 'zone-inputs', inputs })} />
    <button className="button primary compact" disabled={busy || !online} onClick={() => send({ action: 'zone-sample' })}>
      <Activity size={16} /> Gửi mẫu môi trường
    </button>
    <small className="sim-time">Bản tin gần nhất {zone.sentAt ? new Date(zone.sentAt).toLocaleTimeString('vi-VN') : '—'}</small>
  </section>;
}

function GatePanel({ gate, cards, send, busy }) {
  const [uid, setUid] = useState('');
  const swipe = (value) => send({ action: 'gate-swipe', value });
  return <section className="sim-panel sim-gate"><Controls title="ESP32-S3 #2 · Cổng thư viện" chip="RC522 · OLED SSD1306 · Còi · LED · Nút IN/OUT"
    Icon={CreditCard} board={gate} target="gate" send={send} busy={busy} />
    <div className="sim-gate-layout"><div>
      <div className={`sim-oled ${gate.message === null ? 'screen-off' : ''}`} aria-label="Màn hình OLED G01">
        {gate.message !== null && <><small>CỔNG G01 · THƯ VIỆN A2</small><strong>{gate.direction === 'IN' ? 'VÀO · IN' : 'RA · OUT'}</strong>
          <span>Ghế trống {gate.free ?? '—'}</span><p>{gate.message}</p></>}
      </div>
      <div className="sim-gate-output"><div className="sim-indicators" aria-label={`LED cổng ${ledNames[gate.led]}`}>
        <i className={gate.led === 'GREEN' ? 'green' : ''} /><i className={gate.led === 'RED' ? 'red' : ''} /></div>
        <AudioLines size={17} /><small>{gate.buzzer ? (gate.beep ? `Còi gần nhất ${gate.beep.duration} ms` : 'Còi chờ') : 'Còi tắt'}</small></div>
    </div><div className="sim-gate-actions">
      <button className="button secondary" type="button" disabled={busy || !gate.power} onClick={() => send({ action: 'gate-direction' })}>
        Đổi chiều IN/OUT <strong>{gate.direction}</strong></button>
      <div className="sim-card-list">{cards.map((card) => <button className="button secondary compact" type="button"
        key={card.uid} aria-label={`Quẹt thẻ ${card.label}`} disabled={busy || gate.pending || !gate.power || !gate.rc522}
        onClick={() => swipe(card.uid)}><CreditCard size={15} />{card.label}</button>)}</div>
      <form className="sim-uid" onSubmit={(event) => { event.preventDefault(); swipe(uid.trim()); }}><label>UID tùy chọn<input value={uid}
        onChange={(event) => setUid(event.target.value.toUpperCase())} pattern="([0-9A-F]{8}|[0-9A-F]{14}|[0-9A-F]{20})" maxLength={20} /></label>
        <button className="button secondary compact" disabled={!uid || busy || gate.pending || !gate.rc522 || !gate.power}>Quẹt UID</button></form>
      {gate.lastResult && <p className={`sim-last ${gate.lastResult.granted ? 'granted' : 'denied'}`} role="status">
        <strong>Kết quả gần nhất</strong> {gate.lastResult.message}</p>}
      <div className="sim-toggle-row">{[['rc522', 'RC522'], ['ssd1306', 'OLED'], ['buzzer', 'Còi'], ['leds', 'LED cổng']].map(([key, title]) =>
        <Switch key={key} label={title} active={gate[key]} disabled={busy}
          onClick={() => send({ action: 'gate-inputs', inputs: { [key]: !gate[key] } })} />)}</div>
      <small>Hàng đợi RFID {gate.queued}/128</small>
    </div></div>
  </section>;
}

export default function Simulator() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [sound, setSound] = useState(false);
  const revision = useRef(0);
  const inAction = useRef(false);
  const audio = useRef(null);
  const lastPlayed = useRef(0);

  useEffect(() => {
    const controller = new AbortController();
    let timer;
    async function refresh() {
      const seen = revision.current;
      if (!inAction.current) {
        try {
          const next = await simApi('state', undefined, controller.signal);
          if (!controller.signal.aborted && seen === revision.current) setData(next);
        } catch (error) { if (!controller.signal.aborted) setError(error.message); }
      }
      if (!controller.signal.aborted) timer = setTimeout(refresh, 300);
    }
    void refresh();
    return () => { controller.abort(); clearTimeout(timer); void audio.current?.close(); };
  }, []);

  useEffect(() => {
    const beep = data?.gate.beep;
    const device = audio.current;
    if (!sound || !device || !beep || lastPlayed.current >= beep.id || Date.now() - beep.at > 1500) return;
    lastPlayed.current = beep.id;
    const oscillator = device.createOscillator();
    const gain = device.createGain();
    oscillator.frequency.value = 680;
    gain.gain.value = 0.075;
    oscillator.connect(gain).connect(device.destination);
    oscillator.start();
    oscillator.stop(device.currentTime + beep.duration / 1000);
  }, [data?.gate.beep, sound]);

  async function toggleSound() {
    if (sound) { setSound(false); return; }
    try {
      if (!audio.current) audio.current = new AudioContext();
      await audio.current.resume();
      lastPlayed.current = data?.gate.beep?.id ?? 0;
      setSound(true);
    } catch { setError('Trình duyệt chưa bật được âm thanh.'); }
  }

  async function send(body) {
    if (inAction.current) return;
    inAction.current = true;
    ++revision.current;
    setBusy(true);
    setError('');
    try { setData(await simApi('action', body)); }
    catch (error) { setError(error.message); }
    finally { inAction.current = false; setBusy(false); }
  }

  return <div className="sim-app">
    <header className="sim-top"><div className="sim-top-inner"><div className="sim-brand"><span><CircuitBoard size={24} /></span>
      <div><strong>Sa bàn A2</strong><small>Mô phỏng thiết bị</small></div></div>
      <a className="sim-web-link" href="/"><BookOpen size={17} /> Mở web thư viện <ArrowUpRight size={16} /></a></div></header>
    <main className="sim-content"><div className="sim-intro"><div><h1>Phòng thử thiết bị</h1><p>Điều khiển linh kiện ảo và xem kết quả từ backend qua MQTT.</p></div>
      {data && <div className="sim-toolbar"><Switch label="Đo nhanh" active={data.fast} disabled={busy}
        onClick={() => send({ action: 'speed', value: !data.fast })}><Gauge size={16} /></Switch>
        <Switch label="Âm thanh" active={sound} onClick={toggleSound}><AudioLines size={16} /></Switch></div>}</div>
      {error && <p className="error" role="alert">{error}</p>}
      {data ? <>
        <div className="sim-run-info"><span><Activity size={16} /> Ổn định {data.stableMs / 1000} s</span>
          <span><Radio size={16} /> Nhịp ghế {data.heartbeatMs / 1000} s · môi trường {data.environmentMs / 1000} s</span></div>
        <section className="sim-panel sim-seat-panel"><Controls title="ESP32-S3 #1 · Bàn T05" chip="Ghế S01 và S02 · Khu A2" Icon={LampDesk}
          board={data.seatBoard} target="seat" send={send} busy={busy} />
          <div className="sim-seat-grid">{data.seats.map((seat) => <SeatPanel key={seat.id} seat={seat} radarMax={data.radarMax} send={send} busy={busy} />)}</div>
          <small className="sim-time">Hàng đợi bản tin ghế {data.seatBoard.queued}/128</small>
        </section>
        <div className="sim-bottom-grid"><EnvironmentPanel zone={data.zone} online={data.seatBoard.online} send={send} busy={busy} />
          <GatePanel gate={data.gate} cards={data.cards} send={send} busy={busy} /></div>
      </> : <p className="sim-empty" role="status">Đang kết nối bộ mô phỏng…</p>}
    </main>
  </div>;
}
