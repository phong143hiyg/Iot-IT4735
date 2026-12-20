import http from 'node:http';
import { Queue, Worker } from 'bullmq';
import cors from 'cors';
import express from 'express';
import { Server } from 'socket.io';
import { startTelegram } from './alerts.js';
import { api, isStaff } from './api.js';
import { assertSecrets, authenticate } from './auth.js';
import { migrate, pool } from './db.js';
import { expireSeatSignals } from './engine.js';
import { reloadPolicy } from './policy.js';
import { connectTransport, getZones, processNoise } from './transport.js';

assertSecrets();
await migrate();
await reloadPolicy();
await expireSeatSignals();
const origins = (process.env.CORS_ORIGINS ?? 'http://localhost:5173,http://127.0.0.1:5173,http://localhost:5174,http://127.0.0.1:5174')
  .split(',').map((origin) => origin.trim()).filter(Boolean);
const corsOptions = { origin: origins };
const app = express();
app.disable('x-powered-by');
app.use(cors(corsOptions));
app.use(express.json({ limit: '16kb' }));

const server = http.createServer(app);
const io = new Server(server, { cors: corsOptions, maxHttpBufferSize: 16 * 1024 });
io.use(async (socket, next) => {
  try {
    const user = await authenticate(socket.handshake.auth?.token);
    if (!user || !isStaff(user)) return next(new Error('Cần tài khoản thủ thư hoặc quản trị'));
    socket.data.user = user;
    next();
  } catch {
    next(new Error('Không xác thực được kết nối'));
  }
});
io.on('connection', (socket) => {
  socket.join('library');
  socket.join('staff');
});

const transport = connectTransport(io);
const telegram = startTelegram();
const redis = { host: process.env.REDIS_HOST ?? '127.0.0.1', port: Number(process.env.REDIS_PORT ?? 6379) };
const queueName = 'library-monitoring';
const options = { connection: redis, prefix: process.env.QUEUE_PREFIX ?? 'smart-library' };
const queue = new Queue(queueName, options);
const worker = new Worker(queueName, async () => {
  const ids = await expireSeatSignals();
  if (ids.length) await transport.seatChanged(ids);
  if (await processNoise()) io.to('library').emit('zones:updated', await getZones());
  telegram.pump();
  transport.flushLeds();
}, options);
worker.on('error', (error) => console.error('[Jobs]', error.message));
worker.on('failed', (job, error) => console.error(`[Job ${job?.name}]`, error.message));
await queue.upsertJobScheduler('monitor-library', { every: 1000 }, {
  name: 'monitor-library', opts: { removeOnComplete: 5, removeOnFail: 25 }
});

app.get('/', (req, res) => res.json({ service: 'Smart Library API', health: '/api/health' }));
app.use('/api', api(io, transport, () => worker.isRunning()));
app.use((req, res) => res.status(404).json({ error: 'Không tìm thấy đường dẫn' }));
app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error.code === '23505') return res.status(409).json({ error: 'Dữ liệu đã được sử dụng' });
  const status = Number.isInteger(error.status) && error.status >= 400 && error.status <= 499 ? error.status : 500;
  if (status === 500) console.error('[HTTP]', error);
  res.status(status).json({ error: status === 500 ? 'Lỗi máy chủ' : error.message });
});
server.listen(Number(process.env.PORT ?? 3000), '0.0.0.0', () => console.log('[API] Smart Library ready'));

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, async () => {
    telegram.stop();
    await io.close();
    await worker.close();
    await queue.close();
    await transport.client.endAsync(true);
    await pool.end();
  });
}
