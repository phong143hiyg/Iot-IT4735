import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import pg from 'pg';

export const pool = new pg.Pool({ max: 15, connectionTimeoutMillis: 5000 });

export async function transaction(work) {
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    const result = await work(db);
    await db.query('COMMIT');
    return result;
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally {
    db.release();
  }
}

export async function migrate() {
  const schemaFiles = ['schema.sql', 'phase-d.sql'];
  const schemas = await Promise.all(schemaFiles.map((file) => readFile(new URL(`../sql/${file}`, import.meta.url), 'utf8')));
  await transaction(async (db) => {
    await db.query('SELECT pg_advisory_xact_lock(74022001)');
    for (const schema of schemas) await db.query(schema);
    await db.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY)');
    for (const migration of ['management.sql', 'seat-nearby.sql', 'remove-seat-items.sql']) {
      const { rowCount } = await db.query('INSERT INTO schema_migrations (name) VALUES ($1) ON CONFLICT DO NOTHING', [migration]);
      if (rowCount) await db.query(await readFile(new URL(`../sql/${migration}`, import.meta.url), 'utf8'));
    }
  });
}
