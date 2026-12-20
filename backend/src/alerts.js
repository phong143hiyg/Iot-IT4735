import { createHash, randomBytes } from 'node:crypto';
import { pool, transaction } from './db.js';
import { HttpError } from './engine.js';

const hash = (value) => createHash('sha256').update(value).digest('hex');
const token = process.env.TELEGRAM_BOT_TOKEN ?? '';
const username = (process.env.TELEGRAM_BOT_USERNAME ?? '').replace(/^@/, '');
const enabled = /^\d+:[\w-]+$/.test(token) && /^[a-z\d_]{5,32}$/i.test(username);

export async function listAlerts(userId) {
  const { rows } = await pool.query(`SELECT notification_id, message, created_at, read_at FROM notifications
    WHERE user_id = $1 AND event_key LIKE 'noise:%' ORDER BY notification_id DESC LIMIT 50`, [userId]);
  return rows;
}

export async function markAlertsRead(userId) {
  await pool.query(`UPDATE notifications SET read_at = now()
    WHERE user_id = $1 AND read_at IS NULL AND event_key LIKE 'noise:%'`, [userId]);
}

export async function telegramStatus(userId) {
  const { rows: [user] } = await pool.query('SELECT telegram_chat_id IS NOT NULL AS linked FROM users WHERE user_id = $1', [userId]);
  return { enabled, linked: Boolean(user?.linked) };
}

export async function telegramLink(userId) {
  if (!enabled) throw new HttpError(503, 'Telegram chưa được cấu hình trên máy chủ');
  const code = randomBytes(24).toString('base64url');
  await transaction(async (db) => {
    await db.query('SELECT 1 FROM users WHERE user_id = $1 FOR UPDATE', [userId]);
    await db.query('DELETE FROM telegram_links WHERE user_id = $1 OR expires_at <= now()', [userId]);
    await db.query(`INSERT INTO telegram_links (token_hash, user_id, expires_at)
      VALUES ($1, $2, now() + interval '10 minutes')`, [hash(code), userId]);
  });
  return { url: `https://t.me/${username}?start=${code}`, valid_seconds: 600 };
}

export async function unlinkTelegram(userId) {
  await transaction(async (db) => {
    await db.query('UPDATE users SET telegram_chat_id = NULL, telegram_linked_at = NULL WHERE user_id = $1', [userId]);
    await db.query('DELETE FROM telegram_links WHERE user_id = $1', [userId]);
  });
}

async function call(method, body, signal) {
  const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal
  });
  const data = await response.json();
  if (!response.ok || !data.ok) throw new Error(`Telegram ${method}: HTTP ${response.status}`);
  return data.result;
}

async function redeemUpdate(update, signal) {
  const message = update.message;
  if (message?.chat?.type !== 'private' || !Number.isSafeInteger(message.chat.id)) return;
  const code = /^\/start(?:@\w+)?\s+([\w-]{32})$/.exec(message.text ?? '')?.[1];
  if (!code) return;
  const chatId = message.chat.id;
  let linked;
  try {
    linked = await transaction(async (db) => {
      const { rows: [link] } = await db.query('SELECT user_id FROM telegram_links WHERE token_hash = $1', [hash(code)]);
      if (!link) return false;
      await db.query('SELECT 1 FROM users WHERE user_id = $1 FOR UPDATE', [link.user_id]);
      const used = await db.query('DELETE FROM telegram_links WHERE token_hash = $1 AND expires_at > now()', [hash(code)]);
      if (!used.rowCount) return false;
      await db.query(`UPDATE users SET telegram_chat_id = $2, telegram_linked_at = now()
        WHERE user_id = $1`, [link.user_id, chatId]);
      return true;
    });
  } catch (error) {
    if (error.code !== '23505') throw error;
    linked = false;
  }
  await call('sendMessage', { chat_id: chatId, text: linked ? 'Đã liên kết với Thư viện A2.' :
    'Liên kết đã hết hạn, đã dùng hoặc tài khoản Telegram đã được gán. Hãy kiểm tra trong web thư viện.' },
  AbortSignal.any([signal, AbortSignal.timeout(5000)]));
}

export function startTelegram() {
  const controller = new AbortController();
  const { signal } = controller;
  if (!enabled) return { stop() {}, pump() {} };

  let offset = 0;
  const poll = async () => {
    while (!signal.aborted) {
      try {
        const updates = await call('getUpdates', { offset, timeout: 25, allowed_updates: ['message'] },
          AbortSignal.any([signal, AbortSignal.timeout(33000)]));
        for (const update of updates) {
          offset = update.update_id + 1;
          try { await redeemUpdate(update, signal); } catch { console.error('[Telegram] Could not process link'); }
        }
      } catch {
        if (!signal.aborted) {
          console.error('[Telegram] Could not fetch updates');
          await new Promise((resolve) => setTimeout(resolve, 5000));
        }
      }
    }
  };
  void poll();

  let pumping = false;
  async function pump() {
    if (pumping || signal.aborted) return;
    pumping = true;
    try {
      const { rows } = await pool.query(`WITH due AS (
        SELECT n.notification_id, u.telegram_chat_id FROM notifications n JOIN users u USING (user_id)
        WHERE n.event_key LIKE 'noise:%' AND n.telegram_sent_at IS NULL AND n.telegram_next_at <= now() AND u.telegram_chat_id IS NOT NULL
          AND n.created_at >= u.telegram_linked_at AND n.created_at >= now() - interval '1 day'
        ORDER BY n.notification_id LIMIT 8 FOR UPDATE OF n SKIP LOCKED
      ) UPDATE notifications n SET telegram_next_at = now() + interval '1 minute' FROM due
        WHERE n.notification_id = due.notification_id RETURNING n.notification_id, n.message, due.telegram_chat_id`);
      for (const item of rows) {
        try {
          await call('sendMessage', { chat_id: item.telegram_chat_id, text: item.message },
            AbortSignal.any([signal, AbortSignal.timeout(5000)]));
          await pool.query('UPDATE notifications SET telegram_sent_at = now() WHERE notification_id = $1',
            [item.notification_id]);
        } catch { console.error('[Telegram] Delivery failed, will retry'); }
      }
    } catch { console.error('[Telegram] Could not claim notifications'); }
    finally { pumping = false; }
  }

  return { stop: () => controller.abort(), pump };
}
