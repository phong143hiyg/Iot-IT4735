import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Armchair, BookOpen, Layers3, X } from 'lucide-react';
import { displayedSeatState, seatStates } from './api';
import { SeatLog } from './seat-log';

export function Brand() {
  return <div className="brand"><span className="brand-mark"><BookOpen size={19} /></span>
    <span><strong>Thư viện A2</strong><small>Quản lý thư viện</small></span></div>;
}

export function Tag({ state }) {
  const item = seatStates[state] ?? { label: state, key: 'disabled' };
  return <span className={`tag ${item.key}`}><i />{item.label}</span>;
}

export function Legend() {
  return <div className="legend">{Object.keys(seatStates).map((state) => <Tag key={state} state={state} />)}</div>;
}

export function Empty({ title, text }) {
  return <div className="empty"><Layers3 size={23} /><strong>{title}</strong>{text && <p>{text}</p>}</div>;
}

export function Modal({ title, children, onClose }) {
  const ref = useRef(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog.open) dialog.showModal();
    return () => { if (dialog.open) dialog.close(); };
  }, []);
  return <dialog ref={ref} className="modal" aria-labelledby="dialog-title" onCancel={(event) => { event.preventDefault(); onClose(); }}>
    <header><h2 id="dialog-title">{title}</h2><button type="button" className="icon-button" aria-label="Đóng" onClick={onClose}><X size={20} /></button></header>
    {children}
  </dialog>;
}

function SeatPreview({ seat, anchor, token, stayOpen, closeSoon }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const element = ref.current;
    function place() {
      const chair = anchor.getBoundingClientRect();
      const margin = 8;
      const width = element.offsetWidth;
      const height = element.offsetHeight;
      const below = chair.bottom + margin;
      const left = chair.left + (chair.width - width) / 2;
      element.style.left = `${Math.max(margin, Math.min(left, window.innerWidth - width - margin))}px`;
      element.style.top = `${below + height <= window.innerHeight - margin
        ? below : Math.max(margin, chair.top - height - margin)}px`;
    }
    place();
    const observer = new ResizeObserver(place);
    observer.observe(element);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [anchor]);

  return createPortal(
    <div id="seat-log-preview" role="tooltip" ref={ref} className="seat-log-preview"
      onPointerEnter={stayOpen} onPointerLeave={closeSoon}>
      <div className="seat-log-title"><strong>Ghế {seat.seat_code} · Bàn {seat.table_code}</strong>
        <Tag state={displayedSeatState(seat)} /></div>
      <SeatLog key={seat.seat_id} token={token} seatId={seat.seat_id} limit={3} />
    </div>,
    document.body
  );
}

export function FloorMap({ seats, onSeat, token }) {
  const [preview, setPreview] = useState(null);
  const closeTimer = useRef(null);
  const visible = seats.find((seat) => seat.seat_id === preview?.seatId);
  useEffect(() => {
    function dismiss(event) {
      if (event.key === 'Escape') {
        clearTimeout(closeTimer.current);
        setPreview(null);
      }
    }
    window.addEventListener('keydown', dismiss);
    return () => {
      window.removeEventListener('keydown', dismiss);
      clearTimeout(closeTimer.current);
    };
  }, []);

  function stayOpen() {
    clearTimeout(closeTimer.current);
  }
  function closeSoon() {
    stayOpen();
    closeTimer.current = setTimeout(() => setPreview(null), 170);
  }
  function showPreview(anchor, seatId) {
    stayOpen();
    setPreview({ anchor, seatId });
  }

  if (!seats.length) return <Empty title="Khu này chưa có chỗ ngồi" />;
  const tables = Object.groupBy(seats, (seat) => seat.table_code);
  return <div className="floor-map">
    <div className="floor-plan" aria-label="Sơ đồ bàn và ghế của thư viện">
      <div className="window-line" aria-hidden="true" /><span className="floor-side">Khu đọc</span>
      <div className="table-list">{Object.entries(tables).map(([table, chairs]) => <div className="table-unit" key={table}>
        <div className="table-top"><span>Bàn {table}</span></div>
        <div className="chair-row">{chairs.map((seat) => {
          const state = displayedSeatState(seat);
          const info = seatStates[state];
          return <button type="button" key={seat.seat_id}
            aria-label={`Ghế ${seat.seat_code}, ${info?.label ?? state}`}
            aria-describedby={visible?.seat_id === seat.seat_id ? 'seat-log-preview' : undefined}
            className={`chair ${info?.key}`}
            onPointerEnter={(event) => {
              if (event.pointerType !== 'touch') showPreview(event.currentTarget, seat.seat_id);
            }}
            onPointerLeave={closeSoon}
            onFocus={(event) => {
              if (event.currentTarget.matches(':focus-visible')) showPreview(event.currentTarget, seat.seat_id);
            }}
            onBlur={closeSoon}
            onClick={() => { stayOpen(); setPreview(null); onSeat(seat); }}>
            <Armchair size={22} aria-hidden="true" /><strong>{seat.seat_code}</strong>
          </button>;
        })}</div>
      </div>)}</div>
      <span className="floor-entrance">Lối vào</span>
    </div>
    <Legend />
    {visible && <SeatPreview seat={visible} anchor={preview.anchor} token={token} stayOpen={stayOpen} closeSoon={closeSoon} />}
  </div>;
}
