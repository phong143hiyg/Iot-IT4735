import mqtt from 'mqtt';

export class DeviceLink {
  constructor({ id, username, password, topics, receive, handleOnline }) {
    this.id = id;
    this.username = username;
    this.password = password;
    this.topics = topics;
    this.receive = receive;
    this.handleOnline = handleOnline;
    this.statusTopic = `lib/dev/${id}/status`;
    this.queue = [];
    this.inFlight = null;
    this.client = null;
    this.connected = false;
    this.power = true;
    this.wifi = true;
  }

  connect() {
    if (this.client || !this.power || !this.wifi) return;
    const client = mqtt.connect(process.env.MQTT_URL, {
      clientId: this.id, username: this.username, password: this.password, reconnectPeriod: 1200,
      connectTimeout: 4000, clean: true, keepalive: 20, resubscribe: false,
      will: { topic: this.statusTopic, payload: '{"status":"offline"}', qos: 1, retain: true }
    });
    this.client = client;
    client.on('error', (error) => console.error(`[Sim ${this.id}] ${error.message}`));
    client.on('close', () => {
      if (this.client !== client) return;
      this.connected = false;
    });
    client.on('connect', () => {
      if (this.client !== client) return;
      client.subscribe(this.topics, { qos: 1 }, (error, grants) => {
        if (this.client !== client || !client.connected) return;
        if (error || grants.some(({ qos }) => qos === 128)) {
          console.error(`[Sim ${this.id}] MQTT subscription rejected`);
          return;
        }
        this.connected = true;
        this.report(this.statusTopic, { status: 'online', fw_version: 'simulator-1.0' }, 1, true);
        this.handleOnline?.();
        this.drain();
      });
    });
    client.on('message', (topic, payload, packet) => {
      if (this.client !== client) return;
      let body;
      try { body = JSON.parse(payload); } catch { return; }
      if (body && typeof body === 'object' && !Array.isArray(body)) this.receive(topic, body, packet);
    });
  }

  disconnect() {
    const client = this.client;
    this.client = null;
    this.connected = false;
    this.inFlight = null;
    if (!client) return;
    // Dropping the transport without a DISCONNECT packet lets Mosquitto send the Will.
    client.stream?.destroy();
    client.end(true);
  }

  set(state, value) {
    if (this[state] === value) return;
    this[state] = value;
    if (!this.power) this.queue.length = 0;
    if (!this.power || !this.wifi) this.disconnect();
    else this.connect();
  }

  report(topic, body, qos = 0, retain = false) {
    return this.connected && this.client.publish(topic, JSON.stringify(body), { qos, retain }) != null;
  }

  enqueue(topic, body) {
    if (this.queue.length >= 128) return false;
    this.queue.push({ topic, body });
    this.drain();
    return true;
  }

  drain() {
    if (this.inFlight || !this.connected || !this.queue.length) return;
    const client = this.client;
    const job = this.queue[0];
    this.inFlight = job;
    client.publish(job.topic, JSON.stringify(job.body), { qos: 1 }, (error) => {
      if (this.client !== client || this.inFlight !== job) return;
      this.inFlight = null;
      if (!error) {
        this.queue.shift();
        this.drain();
      }
    });
  }

  snapshot() {
    return { power: this.power, wifi: this.wifi, online: this.connected, queued: this.queue.length };
  }
}
