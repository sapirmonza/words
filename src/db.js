// =============================================================================
// שכבת מסד נתונים: PostgreSQL אמיתי ב-Railway (DATABASE_URL),
// או PGlite (Postgres מוטמע, בלי התקנה) לפיתוח מקומי בתיקייה ./data
// =============================================================================
import fs from 'node:fs';

let impl = null;

export async function initDb() {
  if (process.env.DATABASE_URL) {
    const { default: pg } = await import('pg');
    const useSsl = !/localhost|127\.0\.0\.1|\.railway\.internal/.test(process.env.DATABASE_URL);
    const pool = new pg.Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: useSsl ? { rejectUnauthorized: false } : false,
      max: 5,
    });
    impl = { query: (text, params) => pool.query(text, params) };
    console.log('[db] using PostgreSQL (DATABASE_URL)');
  } else {
    const { PGlite } = await import('@electric-sql/pglite');
    const dir = process.env.PGLITE_DIR || './data/pglite';
    fs.mkdirSync(dir, { recursive: true });
    const db = new PGlite(dir);
    await db.waitReady;
    impl = { query: (text, params) => db.query(text, params) };
    console.log(`[db] using embedded PGlite at ${dir} (set DATABASE_URL for production)`);
  }
  await migrate();
}

export function query(text, params = []) {
  return impl.query(text, params);
}

async function migrate() {
  const statements = [
    `CREATE TABLE IF NOT EXISTS words (
      id SERIAL PRIMARY KEY,
      word TEXT NOT NULL,
      category TEXT NOT NULL,
      missing_index INT NOT NULL,
      options JSONB NOT NULL,
      context TEXT NOT NULL,
      tip TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'seed',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      UNIQUE (word, category)
    )`,
    `CREATE TABLE IF NOT EXISTS mistakes (
      id SERIAL PRIMARY KEY,
      word TEXT NOT NULL UNIQUE,
      category TEXT NOT NULL,
      missing_index INT NOT NULL,
      options JSONB NOT NULL,
      context TEXT NOT NULL,
      tip TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'game',
      times_failed INT NOT NULL DEFAULT 1,
      mastered BOOLEAN NOT NULL DEFAULT false,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`,
    `CREATE TABLE IF NOT EXISTS attempts (
      id SERIAL PRIMARY KEY,
      word TEXT NOT NULL,
      category TEXT NOT NULL,
      correct BOOLEAN NOT NULL,
      mode TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`,
    `CREATE TABLE IF NOT EXISTS paragraphs (
      id SERIAL PRIMARY KEY,
      prompt TEXT,
      target_words JSONB,
      raw_text TEXT NOT NULL,
      corrected_text TEXT,
      mistakes JSONB,
      feedback TEXT,
      stars INT NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`,
    `CREATE TABLE IF NOT EXISTS content_pool (
      id SERIAL PRIMARY KEY,
      kind TEXT NOT NULL,
      payload JSONB NOT NULL,
      source TEXT NOT NULL DEFAULT 'seed',
      served_at TIMESTAMPTZ,
      served_count INT NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`,
    `CREATE TABLE IF NOT EXISTS kv (
      key TEXT PRIMARY KEY,
      value JSONB NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS allowed_words (
      word TEXT PRIMARY KEY,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`,
    `CREATE INDEX IF NOT EXISTS attempts_cat_idx ON attempts (category)`,
    `CREATE INDEX IF NOT EXISTS pool_kind_idx ON content_pool (kind, served_at)`,

    // ---- משתמשים: חשבון הורה (Google) -> ילדים -> מכשירים ----
    `CREATE TABLE IF NOT EXISTS accounts (
      id SERIAL PRIMARY KEY,
      google_sub TEXT UNIQUE,
      email TEXT NOT NULL UNIQUE,
      name TEXT,
      picture TEXT,
      gemini_key_enc TEXT,
      gemini_key_hint TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`,
    `CREATE TABLE IF NOT EXISTS children (
      id SERIAL PRIMARY KEY,
      account_id INT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      gender TEXT NOT NULL DEFAULT 'boy',
      avatar TEXT NOT NULL DEFAULT '🦁',
      stars INT NOT NULL DEFAULT 0,
      difficulty TEXT NOT NULL DEFAULT 'easy',
      seen JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`,
    `CREATE TABLE IF NOT EXISTS sessions (
      id SERIAL PRIMARY KEY,
      token_hash TEXT NOT NULL UNIQUE,
      account_id INT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      child_id INT REFERENCES children(id) ON DELETE CASCADE,
      role TEXT NOT NULL,
      label TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      last_seen TIMESTAMPTZ NOT NULL DEFAULT now(),
      expires_at TIMESTAMPTZ NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS pair_codes (
      code TEXT PRIMARY KEY,
      account_id INT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      child_id INT NOT NULL REFERENCES children(id) ON DELETE CASCADE,
      expires_at TIMESTAMPTZ NOT NULL
    )`,

    // נתוני תרגול שייכים לילד מסוים
    `ALTER TABLE mistakes ADD COLUMN IF NOT EXISTS child_id INT REFERENCES children(id) ON DELETE CASCADE`,
    `ALTER TABLE attempts ADD COLUMN IF NOT EXISTS child_id INT REFERENCES children(id) ON DELETE CASCADE`,
    `ALTER TABLE paragraphs ADD COLUMN IF NOT EXISTS child_id INT REFERENCES children(id) ON DELETE CASCADE`,
    `ALTER TABLE mistakes DROP CONSTRAINT IF EXISTS mistakes_word_key`,
    `CREATE UNIQUE INDEX IF NOT EXISTS mistakes_child_word_idx ON mistakes (child_id, word)`,
    `CREATE INDEX IF NOT EXISTS attempts_child_idx ON attempts (child_id, category)`,
    `CREATE INDEX IF NOT EXISTS paragraphs_child_idx ON paragraphs (child_id, created_at)`,
    `CREATE INDEX IF NOT EXISTS sessions_account_idx ON sessions (account_id)`,

    // "התיקון שלי": מילה יוצאת מהרשימה רק אחרי הצלחות בכמה ימים שונים
    `ALTER TABLE mistakes ADD COLUMN IF NOT EXISTS correct_days JSONB NOT NULL DEFAULT '[]'::jsonb`,
    `ALTER TABLE mistakes ADD COLUMN IF NOT EXISTS hard_ok BOOLEAN NOT NULL DEFAULT false`,

    // עולם המשחק: התקדמות כללית של הילד (מפה, חנות, חיה, שיאים...) + פעילות יומית
    `ALTER TABLE children ADD COLUMN IF NOT EXISTS meta JSONB NOT NULL DEFAULT '{}'::jsonb`,
    `CREATE TABLE IF NOT EXISTS activity (
      child_id INT NOT NULL REFERENCES children(id) ON DELETE CASCADE,
      day TEXT NOT NULL,
      kind TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (child_id, day, kind)
    )`,
    // פרסים מההורים (ערב פיצה = 300 כוכבים) ובקשות של הילדים
    `CREATE TABLE IF NOT EXISTS reward_items (
      id SERIAL PRIMARY KEY,
      account_id INT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      price INT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`,
    `CREATE TABLE IF NOT EXISTS reward_requests (
      id SERIAL PRIMARY KEY,
      child_id INT NOT NULL REFERENCES children(id) ON DELETE CASCADE,
      item_id INT,
      title TEXT NOT NULL,
      price INT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      decided_at TIMESTAMPTZ
    )`,
    // אתגר חבר בקוד
    `CREATE TABLE IF NOT EXISTS challenges (
      code TEXT PRIMARY KEY,
      code_key TEXT NOT NULL UNIQUE,
      creator_child_id INT REFERENCES children(id) ON DELETE CASCADE,
      mode TEXT NOT NULL,
      items JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`,
    `CREATE TABLE IF NOT EXISTS challenge_results (
      code TEXT NOT NULL REFERENCES challenges(code) ON DELETE CASCADE,
      child_id INT NOT NULL REFERENCES children(id) ON DELETE CASCADE,
      score INT NOT NULL,
      total INT NOT NULL,
      ms INT NOT NULL,
      reactions JSONB NOT NULL DEFAULT '[]'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (code, child_id)
    )`,
    // מסלול מתחילים: תשובות לפי מיומנות, צלילים שההורה הקליט, והקלטות קריאה של הילד
    `CREATE TABLE IF NOT EXISTS b_attempts (
      id SERIAL PRIMARY KEY,
      child_id INT NOT NULL REFERENCES children(id) ON DELETE CASCADE,
      skill TEXT NOT NULL,
      correct BOOLEAN NOT NULL,
      chosen TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`,
    `CREATE INDEX IF NOT EXISTS b_attempts_child_idx ON b_attempts (child_id, created_at)`,
    `CREATE TABLE IF NOT EXISTS audio_clips (
      account_id INT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      key TEXT NOT NULL,
      mime TEXT NOT NULL,
      data TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (account_id, key)
    )`,
    `CREATE TABLE IF NOT EXISTS tts_cache (
      key TEXT PRIMARY KEY,
      text TEXT NOT NULL,
      mime TEXT NOT NULL,
      data TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`,
    `CREATE TABLE IF NOT EXISTS reading_recordings (
      id SERIAL PRIMARY KEY,
      child_id INT NOT NULL REFERENCES children(id) ON DELETE CASCADE,
      text TEXT NOT NULL,
      mime TEXT NOT NULL,
      data TEXT NOT NULL,
      ms INT NOT NULL DEFAULT 0,
      result JSONB,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`,
    // הורים נוספים באותה משפחה (למשל בן/בת זוג): נכנסים עם Google למשפחה הקיימת
    `CREATE TABLE IF NOT EXISTS account_members (
      email TEXT PRIMARY KEY,
      account_id INT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      added_by TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`,
    `ALTER TABLE sessions ADD COLUMN IF NOT EXISTS member_email TEXT`,
  ];
  for (const s of statements) await query(s);
}

export async function kvGet(key, fallback = null) {
  const { rows } = await query('SELECT value FROM kv WHERE key = $1', [key]);
  return rows.length ? rows[0].value : fallback;
}

export async function kvSet(key, value) {
  await query(
    `INSERT INTO kv (key, value) VALUES ($1, $2)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [key, JSON.stringify(value)],
  );
}
