const historyLimit = 600;
const seatLimit = 12;

export function createSeatLogs() {
  const entries = [];
  let id = 0;

  return {
    append(seatId, readings) {
      entries.push({ id: ++id, seat_id: seatId, received_at: new Date(), readings });
      if (entries.length > historyLimit) entries.shift();
    },
    recent(seatId) {
      return entries.filter((entry) => entry.seat_id === seatId).slice(-seatLimit).reverse();
    }
  };
}
