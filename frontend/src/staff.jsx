import { useEffect, useRef, useState } from 'react';
import { Activity, CreditCard, Download, Radio, Signal } from 'lucide-react';
import { api, clock, dateTime, download } from './api';
import { Empty } from './components';

function useRemote(path, token, revision) {
  const [state, setState] = useState({ path, data: null, error: '' });
  useEffect(() => {
    let active = true;
    api(path, token).then((data) => { if (active) setState({ path, data, error: '' }); })
      .catch((error) => { if (active) setState({ path, data: null, error: error.message }); });
    return () => { active = false; };
  }, [path, token, revision]);
  return state.path === path ? state : { data: null, error: '' };
}

function Trend({ points, keyName, blue, title }) {
  const target = useRef(null);
  useEffect(() => {
    let alive = true;
    let chart;
    void import('chart.js/auto').then(({ default: Chart }) => {
      if (!alive) return;
      const color = blue ? '#477fe4' : '#10866f';
      chart = new Chart(target.current, {
        type: 'line',
        data: { labels: points.map((point) => clock(point.hour)), datasets: [{
          label: title, data: points.map((point) => point[keyName]), borderColor: color,
          backgroundColor: blue ? '#477fe415' : '#10866f19', fill: true, tension: 0.28,
          borderWidth: 2, pointRadius: 2, spanGaps: false
        }] },
        options: { animation: false, responsive: true, maintainAspectRatio: false,
          plugins: { legend: { display: false } }, scales: {
            y: { beginAtZero: !blue, min: blue ? undefined : 0, max: blue ? undefined : 100, grid: { color: '#e8edf2' } },
            x: { ticks: { maxTicksLimit: 6 }, grid: { display: false } }
          } }
      });
    });
    return () => { alive = false; chart?.destroy(); };
  }, [points, keyName, blue, title]);
  return <div className="chart-frame"><canvas ref={target} role="img" aria-label={`${title} trong 24 giờ qua`} /></div>;
}

export function Reports({ token, toast }) {
  const { data, error } = useRemote('/reports', token);
  const average = data?.filter((row) => row.occupancy_pct != null) ?? [];
  const counts = data?.reduce((total, row) => [total[0] + row.gate_in, total[1] + row.gate_out], [0, 0]);
  async function exportCsv() {
    try { download(await api('/reports/csv', token, { raw: true }), 'thu-vien-a2-24h.csv'); }
    catch (error) { toast(error.message, true); }
  }
  return <><header className="page-head"><div><h1>Thống kê</h1><p>Lấp đầy, tiếng ồn và lượt ra vào trong 24 giờ qua</p></div>
    <button type="button" className="button primary" onClick={exportCsv}><Download size={17} /> Xuất CSV</button></header>
    {error && <p className="error" role="alert">{error}</p>}
    {data && <><div className="metrics report-metrics">
      <section className="card metric"><span className="icon-tile teal"><Activity size={19} /></span><div><span>Lấp đầy trung bình</span><strong>
        {average.length ? `${(average.reduce((sum, row) => sum + row.occupancy_pct, 0) / average.length).toFixed(1)}%` : '—'}</strong></div></section>
      <section className="card metric"><span className="icon-tile blue"><Radio size={19} /></span><div><span>Lượt vào hợp lệ</span><strong>{counts[0]}</strong></div></section>
      <section className="card metric"><span className="icon-tile amber"><Radio size={19} /></span><div><span>Lượt ra hợp lệ</span><strong>{counts[1]}</strong></div></section>
    </div><div className="two-grid"><section className="card data-card"><div className="card-head"><h2>Tỷ lệ lấp đầy (%)</h2></div>
      <Trend points={data} keyName="occupancy_pct" title="Lấp đầy (%)" /></section>
      <section className="card data-card"><div className="card-head"><h2>Tiếng ồn (dB)</h2></div>
        {data.some((row) => row.noise_db != null) ? <Trend points={data} keyName="noise_db" blue title="Tiếng ồn (dB)" /> :
          <Empty title="Chưa có bản tin độ ồn" />}</section></div></>}
  </>;
}

export function Devices({ token, devices, gateRevision }) {
  const { data: logs, error } = useRemote('/gate-logs', token, gateRevision);
  return <><header className="page-head"><div><h1>Thiết bị và ra vào</h1><p>Trạng thái thiết bị và nhật ký RFID</p></div></header>
    <div className="two-grid">{devices.map((device) => <section className="card data-card" key={device.device_id}>
      <div className="card-head"><span className="icon-tile teal"><Signal size={18} /></span><h2>{device.device_id}</h2>
        <span className={`tag ${device.status === 'online' ? 'free' : 'disabled'}`}><i />{device.status === 'online' ? 'Trực tuyến' : 'Ngoại tuyến'}</span></div>
      <dl className="readings"><div><dt>Khu vực</dt><dd>{device.zone_id}</dd></div><div><dt>Tín hiệu Wi-Fi</dt><dd>{device.rssi == null ? '—' : `${device.rssi} dBm`}</dd></div>
        <div><dt>Firmware</dt><dd>{device.fw_version ?? '—'}</dd></div><div><dt>Ghi nhận gần nhất</dt><dd>{dateTime(device.last_seen)}</dd></div></dl>
    </section>)}</div>
    <section className="card data-card section-gap"><div className="card-head"><h2>Nhật ký quẹt thẻ</h2></div>
      {error && <p className="error" role="alert">{error}</p>}
      {logs?.length ? <div className="table-scroll"><table><thead><tr><th>Thời điểm</th><th>Gate</th><th>UID</th><th>Mã tài khoản</th><th>Chiều</th><th>Kết quả</th></tr></thead>
        <tbody>{logs.map((row) => <tr key={row.gate_log_id}><td>{dateTime(row.ts)}</td><td>{row.gate_id}</td><td><code>{row.card_uid}</code></td><td>{row.student_code ?? '—'}</td>
          <td>{row.direction === 'IN' ? 'Vào' : 'Ra'}</td><td><span className={`tag ${row.granted ? 'free' : 'items'}`}><i />{row.granted ? 'Chấp nhận' : 'Từ chối'}</span></td></tr>)}</tbody></table></div> :
        <Empty title="Chưa có lượt quẹt" />}
    </section>
  </>;
}

const settingFields = {
  noise_db: ['Ngưỡng ồn (dB)', 120], noise_s: ['Thời gian vượt ngưỡng (giây)', 86400],
  low_light_lux: ['Ngưỡng ánh sáng (lux)', 65535]
};

function CardRegistry({ token, toast }) {
  const [revision, setRevision] = useState(0);
  const [studentCode, setStudentCode] = useState('');
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(false);
  const { data: users, error } = useRemote('/users', token, revision);
  const user = users?.find((row) => row.student_code === studentCode);
  const uid = draft ?? user?.card_uid ?? '';
  async function save(event) {
    event.preventDefault();
    setBusy(true);
    try {
      const updated = await api(`/users/${studentCode}/card`, token, { method: 'PUT', body: { card_uid: uid || null } });
      setDraft(updated.card_uid ?? '');
      setRevision((value) => value + 1);
      toast(updated.card_uid ? 'Đã gán thẻ RFID.' : 'Đã gỡ thẻ RFID.');
    } catch (error) { toast(error.message, true); }
    finally { setBusy(false); }
  }
  return <section className="card data-card section-gap"><div className="card-head">
    <span className="icon-tile teal"><CreditCard size={18} /></span><h2>Gán thẻ RFID</h2></div>
    {error && <p className="error" role="alert">{error}</p>}
    <form onSubmit={save}><div className="settings-grid">
      <label><span id="rfid-account-label">Tài khoản</span><select aria-labelledby="rfid-account-label" value={studentCode} required disabled={busy || !users} onChange={(event) => {
        setStudentCode(event.target.value);
        setDraft(null);
      }}><option value="">Chọn tài khoản</option>
        {users?.map((row) => <option key={row.user_id} value={row.student_code}>{row.student_code} · {row.full_name}</option>)}
      </select></label>
      <label>UID thẻ<input value={uid} maxLength={20} pattern="[0-9A-F]{8}|[0-9A-F]{14}|[0-9A-F]{20}"
        placeholder="Để trống để gỡ thẻ" disabled={!user || busy}
        onChange={(event) => setDraft(event.target.value.trim().toUpperCase())} /></label>
    </div><button className="button primary" disabled={!user || busy || uid === (user.card_uid ?? '')}>Lưu thẻ</button></form>
  </section>;
}

export function Administration({ token, settings, refresh, toast }) {
  const [draft, setDraft] = useState({});
  const [busy, setBusy] = useState(false);
  async function save(event) {
    event.preventDefault();
    setBusy(true);
    try {
      await api('/settings', token, { method: 'PUT', body: Object.fromEntries(Object.entries(draft).map(([key, value]) => [key, Number(value)])) });
      setDraft({});
      await refresh();
      toast('Đã lưu ngưỡng cảnh báo.');
    } catch (error) { toast(error.message, true); }
    finally { setBusy(false); }
  }
  return <><header className="page-head"><div><h1>Quản trị</h1><p>Cấu hình cảnh báo môi trường và gán thẻ RFID</p></div></header>
    <section className="card data-card"><div className="card-head"><h2>Ngưỡng cảnh báo môi trường</h2>
      {settings.demo_fast_mode && <span className="tag items">Demo · độ ồn 10 giây</span>}</div>
      <form onSubmit={save}><div className="settings-grid">{Object.entries(settingFields).filter(([key]) => settings[key] != null)
        .map(([key, [label, limit]]) => <label key={key}>{label}<input type="number" required min="1" max={limit}
          disabled={busy || (key === 'noise_s' && settings.demo_fast_mode)}
          value={draft[key] ?? settings[key]} onChange={(event) => setDraft({ ...draft, [key]: event.target.value })} /></label>)}</div>
        <button className="button primary" type="submit" disabled={busy || !Object.keys(draft).length}>Lưu ngưỡng</button>
      </form></section>
    <CardRegistry token={token} toast={toast} />
  </>;
}

const archiveLabels = {
  ARCHIVED: 'Đã lưu khi chuyển chế độ', CANCELLED: 'Đã hủy', CHECKED_IN: 'Đã check-in', NO_SHOW: 'Quá hạn', PENDING: 'Chờ check-in'
};

export function BookingArchive({ token }) {
  const [pages, setPages] = useState([null]);
  const cursor = pages.at(-1);
  const path = cursor ? `/archive/reservations?before=${encodeURIComponent(cursor)}` : '/archive/reservations';
  const { data, error } = useRemote(path, token);
  return <><header className="page-head"><div><h1>Lưu trữ đặt chỗ</h1><p>Hồ sơ trước khi chuyển sang chế độ giám sát</p></div></header>
    <section className="card data-card">
      {error && <p className="error" role="alert">{error}</p>}
      {data && (data.items.length ? <div className="table-scroll"><table><thead><tr>
        <th>Tài khoản</th><th>Ghế</th><th>Giờ đặt đến</th><th>Trạng thái</th><th>Check-in</th><th>Kết thúc</th>
      </tr></thead><tbody>{data.items.map((row) => <tr key={row.res_id}>
        <td>{row.student_code}</td><td>{row.seat_id}</td><td>{dateTime(row.start_at)}</td><td>{archiveLabels[row.status] ?? row.status}</td>
        <td>{dateTime(row.checkin_at)}</td><td>{dateTime(row.checkout_at)}</td>
      </tr>)}</tbody></table></div> : <Empty title="Chưa có hồ sơ đặt chỗ cũ" />)}
      {data && (pages.length > 1 || data.next) && <div className="button-row archive-pages">
        <button className="button secondary compact" disabled={pages.length < 2} onClick={() => setPages(pages.slice(0, -1))}>Trang trước</button>
        <button className="button secondary compact" disabled={!data.next} onClick={() => setPages([...pages, data.next])}>Trang sau</button>
      </div>}
    </section></>;
}
