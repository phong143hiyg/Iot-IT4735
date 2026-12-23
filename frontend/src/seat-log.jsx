import { useEffect, useState } from 'react';
import { api } from './api';

const clock = new Intl.DateTimeFormat('vi-VN', {
  hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'Asia/Ho_Chi_Minh'
});
const states = { ABSENT: 'Trống', NEARBY: 'Có người ở gần', PRESENT: 'Có người đang ngồi',
  PRESENT_LOW: 'Chỉ radar phát hiện' };
const value = (number, unit = '') => number == null ? '—' : `${number.toLocaleString('vi-VN')}${unit ? ' ' + unit : ''}`;

export function SeatLog({ token, seatId, limit = 12 }) {
  const [entries, setEntries] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    let timer;
    async function load() {
      try {
        const logs = await api(`/seats/${encodeURIComponent(seatId)}/logs`, token, { signal: controller.signal });
        if (controller.signal.aborted) return;
        setEntries(logs);
        setError('');
      } catch (error) {
        if (!controller.signal.aborted) setError(error.message);
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(load, 1000);
      }
    }
    void load();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [seatId, token]);

  return <>
    {error && <p className="error" role="alert">{error}</p>}
    {entries?.length ? <ol className="seat-log-list" aria-label="Bản tin gần nhất">
      {entries.slice(0, limit).map(({ id, received_at, readings: r }) => <li key={id}>
        <div className="seat-log-row-head"><time dateTime={received_at}>{clock.format(new Date(received_at))}</time>
          <span>{states[r.state] ?? r.state}</span></div>
        <div><strong>FSR402</strong> ADC {value(r.adc)} · đỉnh {value(r.peak)} · áp lực {value(r.pressure)}</div>
        <div><strong>LD2410C</strong> Trong vùng {value(r.distance, 'cm')}</div>
        <div>Động {value(r.moving, 'cm')} (E={value(r.moving_energy)}) · Tĩnh {value(r.stationary, 'cm')} (E={value(r.stationary_energy)})</div>
      </li>)}
    </ol> : !error && <p className="muted small" role="status">{entries ? 'Chưa có bản tin của ghế này.' : 'Đang tải log ghế…'}</p>}
  </>;
}
