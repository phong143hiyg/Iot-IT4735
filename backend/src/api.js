import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { authenticate, login, userColumns } from './auth.js';
import { listAlerts, markAlertsRead } from './alerts.js';
import { pool, transaction } from './db.js';
import { getPresence, getSeats, HttpError, setAvailability } from './engine.js';
import { demo, policy, reloadPolicy, validSetting } from './policy.js';
import { libraryReport, reportCsv } from './reports.js';
import { getZones, validCardUid } from './transport.js';

const seatPattern = /^[A-Z0-9]+(?:-[A-Z0-9]+){2}$/;
export const isStaff = (user) => ['ADMIN', 'LIBRARIAN'].includes(user.role);

export function api(io, transport, isWorkerReady) {
  const router = express.Router();

  router.get('/health', async (req, res) => {
    const database = await pool.query('SELECT 1').then(() => true, () => false);
    const status = { database, mqtt: transport.client.connected, jobs: isWorkerReady() };
    res.status(Object.values(status).every(Boolean) ? 200 : 503).json(status);
  });

  router.post('/auth/login', rateLimit({
    windowMs: 60000, limit: 30, standardHeaders: 'draft-8', legacyHeaders: false,
    message: { error: 'Đã thử đăng nhập quá nhiều lần' }
  }), async (req, res) => {
    const result = await login(req.body?.student_code, req.body?.password);
    if (!result) throw new HttpError(401, 'Mã người dùng hoặc mật khẩu sai');
    if (!isStaff(result.user)) throw new HttpError(403, 'Trang quản lý dành cho thủ thư và quản trị viên');
    res.json(result);
  });

  router.use(async (req, res, next) => {
    const token = /^Bearer (\S+)$/i.exec(req.get('authorization') ?? '')?.[1];
    const user = await authenticate(token);
    if (!user) throw new HttpError(401, 'Cần đăng nhập');
    if (!isStaff(user)) throw new HttpError(403, 'Trang quản lý dành cho thủ thư và quản trị viên');
    req.user = user;
    next();
  });

  router.get('/auth/me', (req, res) => res.json(req.user));
  router.get('/notifications', async (req, res) => res.json(await listAlerts(req.user.user_id)));
  router.post('/notifications/read', async (req, res) => {
    await markAlertsRead(req.user.user_id);
    res.sendStatus(204);
  });

  router.get('/seats', async (req, res) => res.json(await getSeats()));
  router.get('/seats/:seatId/logs', (req, res) => {
    const { seatId } = req.params;
    if (seatId.length > 24 || !seatPattern.test(seatId)) throw new HttpError(400, 'Mã ghế không hợp lệ');
    res.json(transport.seatLogs.recent(seatId));
  });
  router.get('/zones', async (req, res) => res.json(await getZones()));
  router.get('/presence', async (req, res) => res.json(await getPresence()));
  router.put('/seats/:seatId/availability', async (req, res) => {
    const { seatId } = req.params;
    if (seatId.length > 24 || !seatPattern.test(seatId)) throw new HttpError(400, 'Mã ghế không hợp lệ');
    if (typeof req.body?.available !== 'boolean') throw new HttpError(400, 'Cần truyền available dạng boolean');
    await setAvailability(seatId, req.body.available);
    await transport.seatChanged([seatId]);
    res.json((await getSeats([seatId]))[0]);
  });

  router.get('/devices', async (req, res) => {
    res.json((await pool.query('SELECT * FROM devices ORDER BY device_id')).rows);
  });
  router.get('/reports', async (req, res) => res.json(await libraryReport()));
  router.get('/reports/csv', async (req, res) => {
    res.attachment('thu-vien-a2-24h.csv').type('text/csv; charset=utf-8').send(await reportCsv());
  });
  router.get('/gate-logs', async (req, res) => {
    res.json((await pool.query(`SELECT g.*, u.student_code FROM gate_logs g LEFT JOIN users u USING (user_id)
      ORDER BY ts DESC, gate_log_id DESC LIMIT 100`)).rows);
  });
  router.get('/users', async (req, res) => {
    res.json((await pool.query(`SELECT ${userColumns}, card_uid FROM users ORDER BY student_code LIMIT 500`)).rows);
  });
  router.put('/users/:studentCode/card', async (req, res) => {
    const uid = typeof req.body?.card_uid === 'string' ? req.body.card_uid.trim().toUpperCase() : req.body?.card_uid;
    if (uid !== null && !validCardUid(uid)) throw new HttpError(400, 'UID thẻ phải là 4, 7 hoặc 10 byte dạng hex');
    const { rows: [user] } = await pool.query(`UPDATE users SET card_uid = $2 WHERE student_code = $1
      RETURNING ${userColumns}, card_uid`, [req.params.studentCode.toUpperCase(), uid]);
    if (!user) throw new HttpError(404, 'Không tìm thấy tài khoản');
    res.json(user);
  });

  router.get('/settings', (req, res) => res.json({ ...policy, demo_fast_mode: demo }));
  router.put('/settings', async (req, res) => {
    const updates = Object.entries(req.body ?? {});
    if (!updates.length || updates.some(([key, value]) => !validSetting(key, value))) {
      throw new HttpError(400, 'Tham số cấu hình không hợp lệ');
    }
    await transaction(async (db) => {
      for (const [key, value] of updates) await db.query(`INSERT INTO settings (key, value)
        VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [key, value]);
    });
    await reloadPolicy();
    io.to('library').emit('settings:updated', { ...policy, demo_fast_mode: demo });
    res.json({ ...policy, demo_fast_mode: demo });
  });
  return router;
}
