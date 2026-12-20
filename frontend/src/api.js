export async function api(path, token, { method = 'GET', body, raw = false } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(`/api${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    const error = new Error(payload?.error ?? `Yêu cầu thất bại (${response.status})`);
    error.status = response.status;
    throw error;
  }
  if (response.status === 204) return null;
  return raw ? response.blob() : response.json();
}

export const dateTime = (value) => value ? new Intl.DateTimeFormat('vi-VN', {
  dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Ho_Chi_Minh'
}).format(new Date(value)) : '—';

export const clock = (value) => value ? new Intl.DateTimeFormat('vi-VN', {
  hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Ho_Chi_Minh'
}).format(new Date(value)) : '—';

export const seatStates = {
  FREE: { label: 'Trống', key: 'free' }, OCCUPIED: { label: 'Có người', key: 'occupied' },
  NEARBY: { label: 'Có người ở gần, chưa ngồi', key: 'nearby' },
  ITEMS: { label: 'Còn đồ', key: 'items' }, DISABLED: { label: 'Bảo trì', key: 'disabled' },
  OFFLINE: { label: 'Mất tín hiệu', key: 'offline' }
};

export const displayedSeatState = (seat) => seat.state === 'FREE' && seat.presence === 'NEARBY' ? 'NEARBY' : seat.state;

export const roles = { ADMIN: 'Quản trị', LIBRARIAN: 'Thủ thư', STUDENT: 'Sinh viên' };

export function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
