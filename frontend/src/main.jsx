import React, { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { io } from 'socket.io-client';
import { Archive, ArrowRight, Bell, ChartNoAxesCombined, Check, ChevronRight, LayoutGrid, LogOut,
  Radio, Send, Settings2, X } from 'lucide-react';
import '@fontsource-variable/inter';
import { api, dateTime, roles } from './api';
import { Brand, Empty } from './components';
import { StudyMap } from './map';
import { Administration, BookingArchive, Devices, Reports } from './staff';
import './styles.css';

const blank = { seats: [], zones: [], presence: null, devices: [], settings: {} };
const tokenKey = 'a2-library-session';
const Simulator = lazy(() => import('./simulator'));
const tabs = {
  map: ['Tổng quan', LayoutGrid], devices: ['Thiết bị và ra vào', Radio], reports: ['Thống kê', ChartNoAxesCombined],
  manage: ['Quản trị', Settings2], alerts: ['Thông báo', Bell], archive: ['Lưu trữ', Archive]
};

function Login({ onSession, simulation }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    setError('');
    try { onSession(await api('/auth/login', null, { method: 'POST', body: fields })); }
    catch (error) { setError(error.message); }
    finally { setBusy(false); }
  }
  return <main className="login-layout">
    <div className="login-panel"><Brand /><div className="login-content">
      {simulation && <a className="simulation-label" href="/simulator">Sa bàn ảo A2 <ArrowRight size={15} /></a>}
      <h1>Đăng nhập</h1><p>Dành cho thủ thư và quản trị viên.</p>
      <form onSubmit={submit} className="login-form">
        <label>Mã tài khoản<input name="student_code" placeholder="Ví dụ ADMIN" autoComplete="username" maxLength={20} required /></label>
        <label>Mật khẩu<input name="password" type="password" autoComplete="current-password" required /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="button primary" type="submit" disabled={busy}>{busy ? 'Đang đăng nhập…' : 'Đăng nhập'}<ArrowRight size={17} /></button>
      </form></div>
    </div>
    <div className="login-art" aria-hidden="true"><div className="login-plan"><div className="art-window" /><div className="art-table" />
      <div className="art-seats"><i /><i /></div><div className="art-entry" /></div></div>
  </main>;
}

function Notifications({ token, alerts, load, toast }) {
  const [telegram, setTelegram] = useState(null);
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(async () => {
    try { setTelegram(await api('/telegram', token)); }
    catch (error) { toast(error.message, true); }
  }, [token, toast]);
  useEffect(() => { void refresh(); }, [refresh]);

  async function startLink() {
    setBusy(true);
    try { setUrl((await api('/telegram/link', token, { method: 'POST' })).url); }
    catch (error) { toast(error.message, true); }
    finally { setBusy(false); }
  }

  async function unlink() {
    try { await api('/telegram/link', token, { method: 'DELETE' }); setUrl(''); await refresh(); }
    catch (error) { toast(error.message, true); }
  }

  async function read() {
    try { await api('/notifications/read', token, { method: 'POST' }); await load(); }
    catch (error) { toast(error.message, true); }
  }

  return <><header className="page-head"><div><h1>Thông báo</h1><p>Cảnh báo môi trường khu vực</p></div>
    {alerts.some((item) => !item.read_at) && <button className="button secondary" onClick={read}><Check size={17} /> Đánh dấu đã đọc</button>}</header>
    <div className="workspace-grid"><section className="card data-card"><div className="card-head"><h2>Gần đây</h2></div>
      {alerts.length ? <ul className="notification-list">{alerts.map((item) => <li key={item.notification_id} className={item.read_at ? '' : 'unread'}>
        <span className="icon-tile teal"><Bell size={16} /></span><div><strong>{item.message}</strong><small>{dateTime(item.created_at)}</small></div></li>)}</ul> :
        <Empty title="Chưa có thông báo" />}</section>
      <section className="card side-card"><div className="card-head"><span className="icon-tile blue"><Send size={18} /></span><h2>Telegram</h2></div>
        {!telegram ? <p className="muted">Đang tải cấu hình…</p> : !telegram.enabled ? <p className="muted">Bot Telegram chưa được cấu hình.</p> : telegram.linked ?
          <><p className="notice teal"><Check size={16} /> Đã liên kết tài khoản</p><button className="button secondary" onClick={unlink}>Hủy liên kết</button></> :
          url ? <div className="button-row"><a className="button primary" href={url} target="_blank" rel="noreferrer">Mở Telegram</a>
            <button className="button secondary" onClick={refresh}>Kiểm tra liên kết</button></div> :
            <button className="button primary" disabled={busy} onClick={startLink}>Liên kết Telegram</button>}
      </section></div></>;
}

function App({ simulation }) {
  const [token, setToken] = useState(() => sessionStorage.getItem(tokenKey));
  const [user, setUser] = useState(null);
  const [snapshot, setSnapshot] = useState(blank);
  const [page, setPage] = useState(() => location.hash.slice(1) || 'map');
  const [alerts, setAlerts] = useState([]);
  const [online, setOnline] = useState(false);
  const [message, setMessage] = useState(null);
  const [gateRevision, setGateRevision] = useState(0);
  const [loadError, setLoadError] = useState('');
  const revision = useRef(0);
  const active = Object.hasOwn(tabs, page) ? page : 'map';

  function onSession(value) {
    sessionStorage.setItem(tokenKey, value.token);
    setToken(value.token);
    setUser(value.user);
  }

  const signOut = useCallback(() => {
    ++revision.current;
    sessionStorage.removeItem(tokenKey);
    setToken(null);
    setUser(null);
    setSnapshot(blank);
    setAlerts([]);
    setOnline(false);
    setMessage(null);
    setLoadError('');
    location.hash = 'map';
  }, []);
  const toast = useCallback((text, error = false) => setMessage({ text, error }), []);

  useEffect(() => {
    const sync = () => setPage(location.hash.slice(1) || 'map');
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(null), 5200);
    return () => clearTimeout(timer);
  }, [message]);
  useEffect(() => {
    if (!token || user) return;
    let active = true;
    api('/auth/me', token).then((account) => { if (active) setUser(account); })
      .catch((error) => {
        if (!active) return;
        if ([401, 403].includes(error.status)) signOut();
        else setLoadError(error.message);
      });
    return () => { active = false; };
  }, [token, user, signOut]);

  const loadAlerts = useCallback(async () => {
    try { setAlerts(await api('/notifications', token)); }
    catch (error) { if ([401, 403].includes(error.status)) signOut(); }
  }, [token, signOut]);

  const refresh = useCallback(async () => {
    if (!token) return;
    const request = ++revision.current;
    try {
      const [seats, zones, presence, devices, settings] = await Promise.all(
        ['/seats', '/zones', '/presence', '/devices', '/settings'].map((path) => api(path, token)));
      if (request !== revision.current) return;
      setSnapshot({ seats, zones, presence, devices, settings });
      setLoadError('');
    } catch (error) {
      if (request !== revision.current) return;
      if ([401, 403].includes(error.status)) signOut();
      else setLoadError(error.message);
    }
  }, [token, signOut]);

  useEffect(() => {
    if (!token || !user) return;
    void refresh();
    void loadAlerts();
    const socket = io({ auth: { token } });
    let timer;
    const refreshSoon = () => { clearTimeout(timer); timer = setTimeout(refresh, 120); };
    socket.on('connect', () => {
      setOnline(true);
      setGateRevision((value) => value + 1);
      refreshSoon();
    });
    socket.on('disconnect', () => setOnline(false));
    for (const event of ['seat:updated', 'device:updated', 'zones:updated', 'settings:updated']) socket.on(event, refreshSoon);
    socket.on('gate:swipe', () => { setGateRevision((value) => value + 1); refreshSoon(); });
    const poll = setInterval(() => {
      void loadAlerts();
      if (!socket.connected) {
        void refresh();
        setGateRevision((value) => value + 1);
      }
    }, 12000);
    return () => { clearTimeout(timer); clearInterval(poll); socket.disconnect(); };
  }, [token, user, refresh, loadAlerts]);

  if (!token) return <Login onSession={onSession} simulation={simulation} />;
  if (!user) return <main className="bootstrap"><Brand />{loadError ? <><p className="error" role="alert">{loadError}</p>
    <button className="button secondary" onClick={() => location.reload()}>Thử lại</button><button className="link-button" onClick={signOut}>Đăng xuất</button></> : <p>Đang tải tài khoản…</p>}</main>;

  const unread = alerts.filter((alert) => !alert.read_at).length;
  return <div className="shell">
    <aside className="sidebar"><Brand /><nav aria-label="Điều hướng chính">{Object.entries(tabs).map(([key, [label, Icon]]) =>
      <a href={`#${key}`} key={key} className={active === key ? 'selected' : ''} aria-current={active === key ? 'page' : undefined}>
        <Icon size={18} aria-hidden="true" /><span>{label}</span>{key === 'alerts' && unread > 0 && <small>{unread}</small>}</a>)}
      {simulation && <a href="/simulator"><Radio size={18} aria-hidden="true" /><span>Sa bàn ảo</span></a>}</nav>
      <div className="identity"><span className="avatar">{user.full_name.split(/\s+/).at(-1).slice(0, 2).toUpperCase()}</span>
        <div><strong>{user.full_name}</strong><small>{roles[user.role]}</small></div>
        <button className="icon-button" onClick={signOut} title="Đăng xuất" aria-label="Đăng xuất"><LogOut size={18} /></button></div>
    </aside>
    <div className="main-column"><header className="topbar"><div className="breadcrumb"><span>Thư viện A2</span><ChevronRight size={15} /><strong>{tabs[active][0]}</strong></div>
      <div className="topbar-state">{simulation && <span className="simulation-label">Mô phỏng</span>}
        <span className={`connection ${online ? 'live' : ''}`}><i />{online ? 'Trực tuyến' : 'Đang kết nối'}</span></div></header>
      <main className="content">{loadError && <p className="error" role="alert">{loadError} <button className="link-button" onClick={refresh}>Thử lại</button></p>}
        {active === 'map' && <StudyMap token={token} snapshot={snapshot} refresh={refresh} toast={toast} />}
        {active === 'alerts' && <Notifications token={token} alerts={alerts} load={loadAlerts} toast={toast} />}
        {active === 'devices' && <Devices token={token} devices={snapshot.devices} gateRevision={gateRevision} />}
        {active === 'reports' && <Reports token={token} toast={toast} />}
        {active === 'manage' && <Administration token={token} settings={snapshot.settings} refresh={refresh} toast={toast} />}
        {active === 'archive' && <BookingArchive token={token} />}
      </main>
    </div>
    {message && <div className={`toast ${message.error ? 'toast-error' : ''}`} role={message.error ? 'alert' : 'status'}>{!message.error && <Check size={18} />}
      <span>{message.text}</span><button className="icon-button" aria-label="Đóng thông báo" onClick={() => setMessage(null)}><X size={16} /></button></div>}
  </div>;
}

function Launcher() {
  const [simulation, setSimulation] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    fetch('/environment.json', { cache: 'no-store', signal: controller.signal }).then((response) => {
      if (response.headers.get('content-type')?.includes('application/json')) return response.json();
      return null;
    }).then((info) => { if (!controller.signal.aborted) setSimulation(info?.simulation === true); }).catch(() => {});
    return () => controller.abort();
  }, []);
  if (location.pathname.replace(/\/$/, '') === '/simulator') {
    return <Suspense fallback={<main className="bootstrap">Đang tải sa bàn ảo…</main>}><Simulator /></Suspense>;
  }
  return <App simulation={simulation} />;
}

createRoot(document.getElementById('root')).render(<Launcher />);

if (import.meta.env.PROD && window.isSecureContext && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((error) => console.warn('Không cài được ứng dụng web:', error.message));
  });
}
