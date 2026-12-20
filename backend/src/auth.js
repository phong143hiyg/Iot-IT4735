import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { pool } from './db.js';

const issuer = 'smart-library';
export const userColumns = 'user_id, student_code, full_name, role';

export function assertSecrets() {
  if ((process.env.JWT_SECRET?.length ?? 0) < 32) throw new Error('Set JWT_SECRET to at least 32 characters');
}

export async function login(studentCode, password) {
  if (typeof studentCode !== 'string' || typeof password !== 'string' || studentCode.length > 20 ||
      Buffer.byteLength(password, 'utf8') > 72) return null;
  const { rows: [record] } = await pool.query(
    `SELECT ${userColumns}, password_hash FROM users WHERE student_code = $1`, [studentCode.trim().toUpperCase()]);
  if (!record || !await bcrypt.compare(password, record.password_hash)) return null;
  const { password_hash, ...user } = record;
  const token = jwt.sign({}, process.env.JWT_SECRET, {
    subject: user.user_id, issuer, algorithm: 'HS256', expiresIn: '8h'
  });
  return { token, user };
}

export async function authenticate(token) {
  if (typeof token !== 'string') return null;
  let subject;
  try {
    subject = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'], issuer }).sub;
  } catch {
    return null;
  }
  if (typeof subject !== 'string' || !/^[0-9a-f-]{36}$/i.test(subject)) return null;
  const { rows: [user] } = await pool.query(`SELECT ${userColumns} FROM users WHERE user_id = $1`, [subject]);
  return user ?? null;
}
