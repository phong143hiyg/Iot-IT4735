import bcrypt from 'bcryptjs';
import { migrate, pool, transaction } from './db.js';

try {
  await migrate();
  const users = [
    ['SV001', 'Sinh viên 01', 'STUDENT', 'DEMO_STUDENT_1_PASSWORD', 'DEMO_CARD_UID_1'],
    ['SV002', 'Sinh viên 02', 'STUDENT', 'DEMO_STUDENT_2_PASSWORD', 'DEMO_CARD_UID_2'],
    ['ADMIN', 'Quản trị thư viện', 'ADMIN', 'DEMO_ADMIN_PASSWORD', null]
  ];
  const rows = await Promise.all(users.map(async ([code, name, role, passwordKey, uidKey]) => {
    const password = process.env[passwordKey];
    if (!password || password.length < 12 || Buffer.byteLength(password) > 72) {
      throw new Error(`${passwordKey} must have 12–72 bytes`);
    }
    const uid = uidKey ? process.env[uidKey]?.trim().toUpperCase() || null : null;
    if (uid && !/^(?:[0-9A-F]{8}|[0-9A-F]{14}|[0-9A-F]{20})$/.test(uid)) throw new Error(`Invalid ${uidKey}`);
    return [code, name, role, await bcrypt.hash(password, 12), uid];
  }));
  await transaction(async (db) => {
    for (const row of rows) {
      await db.query(`INSERT INTO users (student_code, full_name, role, password_hash, card_uid)
        VALUES ($1, $2, $3, $4, $5) ON CONFLICT (student_code) DO NOTHING`, row);
    }
  });
  console.log('Demo accounts available: SV001, SV002, ADMIN');
} finally {
  await pool.end();
}
