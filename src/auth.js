// =============================================================================
// התחברות והרשאות
//  - הורה נכנס עם Google (רק מיילים שמופיעים ב-ALLOWED_EMAILS)
//  - לכל הורה יש ילדים; כל ילד עם התקדמות משלו
//  - מכשיר של ילד מתחבר עם קוד חד-פעמי שההורה מייצר (בלי חשבון Google לילד)
//  - מפתח Gemini של כל משפחה נשמר מוצפן (AES-256-GCM) ולא חוזר אף פעם לדפדפן
// =============================================================================
import crypto from 'node:crypto';
import { OAuth2Client } from 'google-auth-library';
import { query, kvGet, kvSet } from './db.js';

export const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '';
export const DEV_LOGIN = process.env.DEV_LOGIN === '1' && process.env.NODE_ENV !== 'production';
const ALLOWED = (process.env.ALLOWED_EMAILS || '')
  .split(/[,\s]+/).map((e) => e.trim().toLowerCase()).filter(Boolean);

const COOKIE = 'aluf_sid';
const PARENT_DAYS = 60;
const CHILD_DAYS = 365;
const googleClient = GOOGLE_CLIENT_ID ? new OAuth2Client(GOOGLE_CLIENT_ID) : null;

export function isEmailAllowed(email) {
  return ALLOWED.includes(String(email || '').toLowerCase());
}

// ---------------------------------------------------------------------------
// הצפנת מפתחות
// ---------------------------------------------------------------------------
let encKey = null;
export async function initSecrets() {
  let secret = process.env.APP_SECRET;
  if (!secret) {
    // נוח להתחלה, אבל עדיף להגדיר APP_SECRET – אחרת מי שמשיג את ה-DB משיג גם את מפתח ההצפנה
    secret = await kvGet('app_secret');
    if (!secret) {
      secret = crypto.randomBytes(32).toString('hex');
      await kvSet('app_secret', secret);
    }
    console.warn('[auth] APP_SECRET is not set – using a generated secret stored in the database. Set APP_SECRET in production.');
  }
  encKey = crypto.createHash('sha256').update(String(secret)).digest();
  if (!GOOGLE_CLIENT_ID && !DEV_LOGIN) console.warn('[auth] GOOGLE_CLIENT_ID is not set – nobody can sign in. (For local testing: DEV_LOGIN=1)');
  if (!ALLOWED.length) console.warn('[auth] ALLOWED_EMAILS is empty – nobody can sign in with Google.');
}

export function encryptSecret(plain) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encKey, iv);
  const data = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((b) => b.toString('base64')).join('.');
}

export function decryptSecret(blob) {
  if (!blob) return null;
  try {
    const [iv, tag, data] = blob.split('.').map((s) => Buffer.from(s, 'base64'));
    const decipher = crypto.createDecipheriv('aes-256-gcm', encKey, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    console.error('[auth] could not decrypt a stored key (APP_SECRET changed?)');
    return null;
  }
}

// ---------------------------------------------------------------------------
// עוגיות וחיבורים
// ---------------------------------------------------------------------------
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function setCookie(req, res, value, days) {
  const secure = req.secure || req.get('x-forwarded-proto') === 'https';
  const parts = [`${COOKIE}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${days * 86400}`];
  if (secure) parts.push('Secure');
  res.append('Set-Cookie', parts.join('; '));
}

export function clearCookie(res) {
  res.append('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}

export async function createSession(req, res, { accountId, childId = null, role, label = null, memberEmail = null }) {
  const token = crypto.randomBytes(32).toString('base64url');
  const days = role === 'child' ? CHILD_DAYS : PARENT_DAYS;
  await query(
    `INSERT INTO sessions (token_hash, account_id, child_id, role, label, expires_at, member_email)
     VALUES ($1, $2, $3, $4, $5, now() + ($6 || ' days')::interval, $7)`,
    [sha(token), accountId, childId, role, label, String(days), memberEmail],
  );
  setCookie(req, res, token, days);
}

export async function destroySession(req, res) {
  const token = parseCookies(req.get('cookie'))[COOKIE];
  if (token) await query(`DELETE FROM sessions WHERE token_hash = $1`, [sha(token)]);
  clearCookie(res);
}

/** middleware: מצרף req.auth = { sessionId, role, account, child } אם יש חיבור תקף */
export async function loadSession(req, _res, next) {
  try {
    const token = parseCookies(req.get('cookie'))[COOKIE];
    if (token) {
      const { rows } = await query(
        `SELECT s.id AS session_id, s.role, s.child_id, s.member_email, a.id AS account_id, a.email, a.name, a.picture,
                a.gemini_key_enc, a.gemini_key_hint
         FROM sessions s JOIN accounts a ON a.id = s.account_id
         WHERE s.token_hash = $1 AND s.expires_at > now()`,
        [sha(token)],
      );
      const s = rows[0];
      if (s) {
        let child = null;
        if (s.child_id) {
          const c = await query(`SELECT * FROM children WHERE id = $1 AND account_id = $2`, [s.child_id, s.account_id]);
          child = c.rows[0] || null;
        }
        req.auth = {
          sessionId: s.session_id,
          role: s.role,
          email: s.member_email || s.email, // מי נכנס בפועל (הורה נוסף או בעל החשבון)
          account: { id: s.account_id, email: s.email, name: s.name, picture: s.picture, geminiKeyEnc: s.gemini_key_enc, geminiKeyHint: s.gemini_key_hint },
          child,
        };
        // עדכון "נראה לאחרונה" לכל היותר פעם בשעה
        query(`UPDATE sessions SET last_seen = now() WHERE id = $1 AND last_seen < now() - interval '1 hour'`, [s.session_id]).catch(() => {});
      }
    }
    next();
  } catch (err) {
    next(err);
  }
}

export function requireLogin(req, res, next) {
  if (!req.auth) return res.status(401).json({ error: 'צריך להתחבר', code: 'login' });
  next();
}

export function requireParent(req, res, next) {
  if (!req.auth) return res.status(401).json({ error: 'צריך להתחבר', code: 'login' });
  if (req.auth.role !== 'parent') return res.status(403).json({ error: 'רק הורה יכול לעשות את זה' });
  next();
}

/** פעולות משחק – צריך ילד פעיל (ילד מחובר, או הורה שבחר ילד) */
export function requireChild(req, res, next) {
  if (!req.auth) return res.status(401).json({ error: 'צריך להתחבר', code: 'login' });
  if (!req.auth.child) return res.status(409).json({ error: 'צריך לבחור מי משחק', code: 'pick_child' });
  next();
}

// ---------------------------------------------------------------------------
// כניסה עם Google
// ---------------------------------------------------------------------------
export async function verifyGoogleCredential(credential) {
  if (!googleClient) throw Object.assign(new Error('Google sign-in is not configured'), { status: 503 });
  const ticket = await googleClient.verifyIdToken({ idToken: credential, audience: GOOGLE_CLIENT_ID });
  const p = ticket.getPayload();
  if (!p?.email || !p.email_verified) throw Object.assign(new Error('חשבון Google בלי מייל מאומת'), { status: 403 });
  return { sub: p.sub, email: p.email.toLowerCase(), name: p.name || p.email, picture: p.picture || null };
}

export async function upsertAccount({ sub, email, name, picture }) {
  const { rows } = await query(
    `INSERT INTO accounts (google_sub, email, name, picture) VALUES ($1, $2, $3, $4)
     ON CONFLICT (email) DO UPDATE SET google_sub = COALESCE(EXCLUDED.google_sub, accounts.google_sub),
       name = EXCLUDED.name, picture = EXCLUDED.picture
     RETURNING *`,
    [sub, email, name, picture],
  );
  return rows[0];
}

/** אם המייל הוזמן כהורה נוסף למשפחה – מחזיר את מספר המשפחה */
export async function memberAccountId(email) {
  const { rows } = await query(`SELECT account_id FROM account_members WHERE email = $1`, [String(email || '').toLowerCase()]);
  return rows[0]?.account_id || null;
}

/** כניסת הורה: הורה שהוזמן נכנס למשפחה שהזמינה אותו, אחרת למשפחה של עצמו */
export async function parentLogin(req, res, profile, label) {
  const memberOf = await memberAccountId(profile.email);
  const accountId = memberOf || (await upsertAccount(profile)).id;
  await createSession(req, res, { accountId, role: 'parent', label, memberEmail: memberOf ? profile.email : null });
}

// ---------------------------------------------------------------------------
// קוד חיבור למכשיר של ילד
// ---------------------------------------------------------------------------
export async function createPairCode(accountId, childId) {
  await query(`DELETE FROM pair_codes WHERE expires_at < now() OR child_id = $1`, [childId]);
  for (let i = 0; i < 5; i++) {
    const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
    try {
      await query(`INSERT INTO pair_codes (code, account_id, child_id, expires_at) VALUES ($1, $2, $3, now() + interval '15 minutes')`, [code, accountId, childId]);
      return code;
    } catch { /* קוד תפוס – מנסים שוב */ }
  }
  throw new Error('could not create code');
}

export async function consumePairCode(code) {
  const { rows } = await query(
    `DELETE FROM pair_codes WHERE code = $1 AND expires_at > now() RETURNING account_id, child_id`,
    [String(code || '').replace(/\D/g, '')],
  );
  return rows[0] || null;
}

// הגבלת ניסיונות פשוטה (קוד חיבור / כניסה) לפי IP
const attempts = new Map();
export function rateLimit(max, windowMs) {
  return (req, res, next) => {
    const key = `${req.path}:${req.ip}`;
    const now = Date.now();
    const list = (attempts.get(key) || []).filter((t) => now - t < windowMs);
    if (list.length >= max) return res.status(429).json({ error: 'יותר מדי ניסיונות, נסו שוב בעוד כמה דקות' });
    list.push(now);
    attempts.set(key, list);
    next();
  };
}
