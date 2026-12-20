import { useEffect, useRef, useState } from 'react';
import { Armchair, BookOpen, Layers3, X } from 'lucide-react';
import { displayedSeatState, seatStates } from './api';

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

export function FloorMap({ seats, onSeat }) {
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
            className={`chair ${info?.key}`} onClick={() => onSeat(seat)}>
            <Armchair size={22} aria-hidden="true" /><strong>{seat.seat_code}</strong>
          </button>;
        })}</div>
      </div>)}</div>
      <span className="floor-entrance">Lối vào</span>
    </div>
    <Legend />
  </div>;
}
