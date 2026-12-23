import { useState } from 'react';
import { Armchair, Check, LayoutGrid, Thermometer, UserRound, Users, Waves } from 'lucide-react';
import { api, clock, displayedSeatState } from './api';
import { FloorMap, Modal, Tag } from './components';
import { SeatLog } from './seat-log';

function Environment({ zone }) {
  return <section className="card side-card"><div className="card-head"><span className="icon-tile teal"><Thermometer size={18} /></span>
    <h2>Môi trường</h2></div>
    {zone?.noise_alert && <div className="notice amber"><Waves size={17} /> Giữ trật tự · vượt ngưỡng ồn</div>}
    {zone?.low_light && <div className="notice amber">Ánh sáng dưới ngưỡng</div>}
    <dl className="readings">{[
      ['Nhiệt độ', zone?.temp, '°C'], ['Độ ẩm', zone?.hum, '%'],
      ['Ánh sáng', zone?.lux, 'lux'], ['Tiếng ồn', zone?.noise_db, 'dB']
    ].map(([label, value, unit]) => <div key={label}><dt>{label}</dt><dd>{value == null ? '—' : <>{Number(value).toLocaleString('vi-VN')} <small>{unit}</small></>}</dd></div>)}</dl>
    {zone?.ts && <p className="muted small">Cập nhật lúc {clock(zone.ts)}</p>}
  </section>;
}

export function StudyMap({ token, snapshot, refresh, toast }) {
  const [zoneId, setZoneId] = useState('');
  const [selected, setSelected] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const zone = snapshot.zones.find((row) => row.zone_id === zoneId) ?? snapshot.zones[0];
  const seats = snapshot.seats.filter((seat) => seat.zone_id === zone?.zone_id);
  const current = seats.find((seat) => seat.seat_id === selected);
  const offlineSeats = seats.filter((seat) => seat.state === 'OFFLINE');
  const count = (state) => zone ? seats.filter((seat) => seat.state === state).length : '—';
  const metrics = [
    ['Trong thư viện', Users, 'blue', snapshot.presence?.total ?? '—'],
    ['Ghế trống', Armchair, 'free', count('FREE')],
    ['Ghế có người', UserRound, 'occupied', count('OCCUPIED')]
  ];

  async function changeAvailability() {
    setBusy(true);
    setError('');
    try {
      await api(`/seats/${current.seat_id}/availability`, token, { method: 'PUT', body: { available: current.state === 'DISABLED' } });
      await refresh();
      toast('Đã cập nhật ghế.');
    } catch (error) { setError(error.message); }
    finally { setBusy(false); }
  }

  return <>
    <header className="page-head"><div><h1>Tổng quan thư viện</h1><p>{zone ? `${zone.name} · ${seats.length} ghế` : 'Đang tải dữ liệu'}</p></div>
      {snapshot.zones.length > 1 && <label className="select-control"><LayoutGrid size={17} /><select aria-label="Chọn khu vực"
        value={zone?.zone_id ?? ''} onChange={(event) => setZoneId(event.target.value)}>
        {snapshot.zones.map((row) => <option key={row.zone_id} value={row.zone_id}>{row.name}</option>)}
      </select></label>}
    </header>
    <div className="metrics">{metrics.map(([label, Icon, color, value]) => <section className="card metric" key={label}>
      <span className={`icon-tile ${color}`}><Icon size={19} /></span><div><span>{label}</span><strong>{value}</strong></div>
    </section>)}</div>
    <div className="workspace-grid"><section className="card map-card"><div className="card-head">
      <span className="icon-tile teal"><LayoutGrid size={18} /></span><h2>Sơ đồ bàn ghế</h2>
      <span className="map-count">{seats.length} ghế</span></div>
      <p className="map-hint muted small">Rê chuột hoặc chạm vào ghế để xem log.</p>
      <FloorMap key={zone?.zone_id} seats={seats} token={token} onSeat={(seat) => { setSelected(seat.seat_id); setError(''); }} />
    </section><div className="side-stack"><Environment zone={zone} />
      <section className="card side-card"><div className="card-head"><h2>Ghế cần kiểm tra</h2></div>
        {offlineSeats.length ? <ul className="alert-list">{offlineSeats.map((seat) => <li key={seat.seat_id}>
          <strong>{seat.seat_id}</strong><span>Mất tín hiệu</span></li>)}</ul> :
          <div className="notice neutral"><Check size={16} /> {zone ? 'Không có ghế cần kiểm tra' : 'Đang tải…'}</div>}
      </section>
    </div></div>
    {current && <Modal title={`Ghế ${current.seat_code}`} onClose={() => setSelected(null)}>
      <div className="seat-detail"><span>Khu {current.zone_id} · Bàn {current.table_code}</span><Tag state={displayedSeatState(current)} /></div>
      {current.sensor_at && <p className="muted">Bản tin gần nhất lúc {clock(current.sensor_at)}</p>}
      <SeatLog key={current.seat_id} token={token} seatId={current.seat_id} />
      {current.state !== 'OCCUPIED' && <button className="button primary" onClick={changeAvailability} disabled={busy}>
        {current.state === 'DISABLED' ? 'Kết thúc bảo trì' : 'Đưa vào bảo trì'}</button>}
      {error && <p className="error" role="alert">{error}</p>}
    </Modal>}
  </>;
}
