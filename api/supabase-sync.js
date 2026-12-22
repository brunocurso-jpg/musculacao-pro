/* Lightweight PostgreSQL (Supabase) persistence mirror for DATA_DIR documents.
 * When DATABASE_URL is set, hydrates DATA_DIR on boot and mirrors every atomicWrite
 * so user accounts, workouts, anamneses, billing, and trainer links survive redeploys. */
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';

const { Pool } = pg;

let pool = null;
let rootDir = null;

function docKeyFor(file) {
  if (!rootDir) return null;
  const rel = path.relative(rootDir, path.resolve(file)).replace(/\\/g, '/');
  if (!rel || rel.startsWith('..') || rel.endsWith('.tmp') || rel.endsWith('.bak')) return null;
  return rel;
}

export async function initSupabaseSync({ dataDir, connectionString = process.env.DATABASE_URL || '' } = {}) {
  if (!connectionString) return false;
  rootDir = path.resolve(dataDir);
  try {
    pool = new Pool({
      connectionString,
      connectionTimeoutMillis: 8000,
      ssl: connectionString.includes('localhost') || connectionString.includes('127.0.0.1')
        ? false
        : { rejectUnauthorized: false }
    });

    await pool.query(`
      CREATE TABLE IF NOT EXISTS opengym_docs (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TIMESTAMPTZ DEFAULT NOW()
      )
    `);

    const { rows } = await pool.query('SELECT key, value FROM opengym_docs');
    for (const row of rows) {
      if (!row.key || row.key.includes('..')) continue;
      const target = path.join(rootDir, row.key);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, row.value, 'utf8');
    }
    console.log(`supabase-sync: hydrated ${rows.length} document(s) into ${rootDir}`);
    return true;
  } catch (err) {
    console.error('supabase-sync init failed (falling back to local disk):', err.message);
    if (pool) { await pool.end().catch(() => {}); pool = null; }
    return false;
  }
}

export function mirrorWriteToSupabase(file, content) {
  if (!pool) return;
  const key = docKeyFor(file);
  if (!key) return;
  const value = typeof content === 'string' ? content : String(content);
  pool.query(
    'INSERT INTO opengym_docs (key, value, updated_at) VALUES ($1, $2, NOW()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()',
    [key, value]
  ).catch(err => console.error('supabase-sync write error:', key, err.message));
}

export async function closeSupabaseSync() {
  if (!pool) return;
  const p = pool;
  pool = null;
  await p.end().catch(() => {});
}
