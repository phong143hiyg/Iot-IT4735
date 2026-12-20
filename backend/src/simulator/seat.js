const nearbyDistanceCm = 30;

export const stages = {
  empty: { adc: 120, moveCm: 0, moveEnergy: 0, stillCm: 0, stillEnergy: 0 },
  bag: { adc: 1700, moveCm: 0, moveEnergy: 0, stillCm: 0, stillEnergy: 0 },
  person: { adc: 2900, moveCm: 45, moveEnergy: 72, stillCm: 45, stillEnergy: 53 },
  still: { adc: 2800, moveCm: 0, moveEnergy: 0, stillCm: 48, stillEnergy: 61 },
  nearby: { adc: 0, moveCm: nearbyDistanceCm, moveEnergy: 64, stillCm: 0, stillEnergy: 0 },
  distant: { adc: 120, moveCm: 130, moveEnergy: 64, stillCm: 115, stillEnergy: 42 }
};

export const ledCommands = new Set(['AUTO', 'OFF', 'GREEN', 'YELLOW', 'RED', 'ORANGE_BLINK', 'PURPLE']);

export class VirtualSeat {
  constructor(id) {
    this.id = id;
    this.topic = `lib/A2/T05/${id}`;
    this.inputs = { ...stages.empty, fsr: true, radar: true, strip: true };
    this.reset();
  }

  reset() {
    this.window = [];
    this.median = null;
    this.peakAdc = 0;
    this.radarPresent = false;
    this.candidate = null;
    this.candidateSince = null;
    this.stable = null;
    this.latest = null;
    this.changed = false;
    this.lastSent = 0;
    this.led = 'AUTO';
    this.threshold = 800;
  }

  sample(now, stableMs, radarMax) {
    const { adc, fsr, radar, moveCm, moveEnergy, stillCm, stillEnergy } = this.inputs;
    this.window.push(fsr ? adc : 0);
    if (this.window.length > 5) this.window.shift();
    if (this.window.length === 5) {
      this.median = [...this.window].sort((a, b) => a - b)[2];
      this.peakAdc = Math.max(this.peakAdc, this.median);
    }
    if (!radar || this.median === null) {
      this.radarPresent = false;
      this.latest = null;
      this.candidate = null;
      this.candidateSince = null;
      return;
    }
    const minEnergy = this.radarPresent ? 10 : 15;
    const moving = moveCm > 0 && moveCm <= radarMax && moveEnergy >= minEnergy;
    const still = stillCm > 0 && stillCm <= radarMax && stillEnergy >= minEnergy;
    this.radarPresent = moving || still;
    const dist_cm = moving && still ? Math.min(moveCm, stillCm) : moving ? moveCm : still ? stillCm : null;
    const nearby = dist_cm === nearbyDistanceCm;
    const pressure = this.median > (nearby ? 0 : this.threshold);
    let state = 'ABSENT';
    if (pressure) state = this.radarPresent ? 'PRESENT' : 'ABSENT_ITEM';
    const current = { state, fsr: Number(pressure), fsr_adc: this.median, radar: Number(this.radarPresent),
      dist_cm, move_cm: moveCm > 0 && moveEnergy > 0 ? moveCm : null,
      still_cm: stillCm > 0 && stillEnergy > 0 ? stillCm : null, move_e: moveEnergy, still_e: stillEnergy };
    this.latest = current;
    if (this.stable?.state === state) this.stable = current;
    if (state !== this.candidate) {
      this.candidate = state;
      this.candidateSince = now;
    } else if (this.stable?.state !== state && now - this.candidateSince >= stableMs) {
      this.stable = current;
      this.changed = true;
    }
  }

  reportedState() {
    const state = this.stable?.state;
    return state === 'ABSENT' && this.latest?.dist_cm === nearbyDistanceCm && this.latest.fsr === 0 ? 'NEARBY' : state;
  }

  send(link, now, heartbeatMs) {
    if (!this.stable || !this.latest) return;
    const heartbeat = link.connected && !link.queue.length && this.inputs.radar && now - this.lastSent >= heartbeatMs;
    if (!this.changed && !heartbeat) return;
    // The seat engine discards older or repeated epoch seconds for each seat.
    const ts = Math.floor(now / 1000);
    if (Math.floor(this.lastSent / 1000) >= ts) return;
    if (link.enqueue(`${this.topic}/state`, { ts, ...this.latest, state: this.reportedState(),
      fsr_adc: this.median, fsr_peak_adc: this.peakAdc, rssi: link.connected ? -48 : 0 })) {
      this.changed = false;
      this.lastSent = now;
      this.peakAdc = 0;
    }
  }

  snapshot(link, now, stableMs) {
    let color = 'OFF';
    if (link.power && this.inputs.strip) {
      color = link.connected ? this.led : 'AUTO';
      if (color === 'AUTO') {
        const localColors = { ABSENT: 'GREEN', ABSENT_ITEM: 'ORANGE_BLINK', PRESENT: 'RED' };
        color = localColors[this.stable?.state] ?? 'OFF';
      }
    }
    const remainingMs = this.candidate && this.candidate !== this.stable?.state ?
      Math.max(0, stableMs - (now - this.candidateSince)) : 0;
    return { id: this.id, inputs: this.inputs, median: this.median, threshold: this.threshold,
      candidate: this.candidate, remainingMs,
      stable: this.stable && { ...this.stable, ...this.latest, state: this.reportedState() },
      sentAt: this.lastSent || null, led: color };
  }
}
