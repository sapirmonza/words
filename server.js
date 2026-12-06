// =============================================================================
// אלוף הכתיב! – שרת Express
// =============================================================================
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initDb, query } from './src/db.js';
import { warmup, isCorrect, suggest, checkText, normalizeWord, addExtraWords, stripPrefix } from './src/spell.js';
import { CATEGORIES, itemFromCorrection, normalizeItem, guessItemShape } from './src/categories.js';
import {
  seedIfNeeded, repairForeignChars, getWordBank, generateWordsForCategory, nextStory, nextPrompt, rowToItem, getBankTips,
} from './src/content.js';
import { offlineCheckParagraph, offlineItem } from './src/offline.js';
import { validateKey, testConnection, lastError, aiLog } from './src/providers.js';
import * as ai from './src/ai.js';
import { registerGameRoutes, recordActivity, STORY_SENTENCES } from './src/game.js';
import { registerBeginnerRoutes, ttsWarm } from './src/beginners.js';
import {
  GOOGLE_CLIENT_ID, DEV_LOGIN, initSecrets, loadSession, requireLogin, requireParent, requireChild,
  verifyGoogleCredential, isEmailAllowed, memberAccountId, parentLogin, createSession, destroySession,
  createPairCode, consumePairCode, encryptSecret, decryptSecret, rateLimit,
} from './src/auth.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.set('trust proxy', 1); // Railway מאחורי proxy (בשביל https ו-IP)
app.use(express.json({ limit: '12mb' }));

// הגנת CSRF פשוטה: כל בקשה שמשנה משהו חייבת header שדפדפן זר לא יכול לשלוח בלי הרשאת CORS
app.use('/api', (req, res, next) => {
  if (req.method === 'GET' || req.get('x-requested-with') === 'aluf') return next();
  res.status(403).json({ error: 'בקשה לא מורשית' });
});

const wrap = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch((err) => {
  console.error(`[api] ${req.method} ${req.path}:`, err);
  const status = err.status || (err instanceof ai.AiError ? 502 : 500);
  res.status(status).json({ error: err.message || 'שגיאת שרת' });
});

app.get('/api/health', (_req, res) => res.json({ ok: true }));
app.get('/api/config', (_req, res) => res.json({
  googleClientId: GOOGLE_CLIENT_ID || null,
  devLogin: DEV_LOGIN,
  categories: Object.fromEntries(Object.entries(CATEGORIES).map(([k, v]) => [k, v.name])),
}));

app.use('/api', loadSession);

/** הקשר AI של המשפחה: המפתח (מפוענח) + מין הילד */
function aiCtx(req) {
  const key = decryptSecret(req.auth?.account?.geminiKeyEnc);
  return key ? { key, gender: req.auth.child?.gender || 'boy' } : null;
}

// ---------------------------------------------------------------------------
// התחברות
// ---------------------------------------------------------------------------
app.post('/api/auth/google', rateLimit(20, 10 * 60 * 1000), wrap(async (req, res) => {
  const profile = await verifyGoogleCredential(String(req.body?.credential || ''));
  // מייל שהוזמן כהורה נוסף מותר גם אם הוא לא ברשימה הכללית
  if (!isEmailAllowed(profile.email) && !(await memberAccountId(profile.email))) {
    return res.status(403).json({ error: `החשבון ${profile.email} לא מאושר. בקשו מבעלי המערכת להוסיף אותו.`, code: 'not_allowed' });
  }
  await parentLogin(req, res, profile, String(req.get('user-agent') || '').slice(0, 120));
  res.json({ ok: true });
}));

// כניסת פיתוח מקומית בלבד (DEV_LOGIN=1, לא בייצור)
app.post('/api/auth/dev', wrap(async (req, res) => {
  if (!DEV_LOGIN) return res.status(404).json({ error: 'not found' });
  const email = String(req.body?.email || 'parent@example.test').toLowerCase();
  await parentLogin(req, res, { sub: null, email, name: email.split('@')[0], picture: null }, 'dev');
  res.json({ ok: true });
}));

app.post('/api/auth/pair', rateLimit(10, 10 * 60 * 1000), wrap(async (req, res) => {
  const pair = await consumePairCode(req.body?.code);
  if (!pair) return res.status(400).json({ error: 'הקוד לא נכון או שפג תוקפו. בקשו מההורים קוד חדש.' });
  await createSession(req, res, {
    accountId: pair.account_id, childId: pair.child_id, role: 'child', label: String(req.get('user-agent') || '').slice(0, 120),
  });
  res.json({ ok: true });
}));

app.post('/api/auth/logout', wrap(async (req, res) => {
  await destroySession(req, res);
  res.json({ ok: true });
}));

app.get('/api/me', requireLogin, wrap(async (req, res) => {
  const { account, role, child } = req.auth;
  const children = role === 'parent'
    ? (await query(`SELECT id, name, gender, avatar, stars FROM children WHERE account_id = $1 ORDER BY id`, [account.id])).rows
    : [];
  res.json({
    role,
    account: { email: req.auth.email || account.email, owner: account.email, name: account.name, picture: account.picture },
    child: child && {
      id: child.id, name: child.name, gender: child.gender, avatar: child.avatar,
      track: (await query(`SELECT meta->>'track' AS track FROM children WHERE id = $1`, [child.id])).rows[0]?.track || 'advanced',
    },
    children,
    ai: { hasKey: Boolean(account.geminiKeyEnc), available: ai.aiAvailable(aiCtx(req)), model: account.geminiKeyEnc ? ai.modelName(aiCtx(req)) : null },
  });
}));

// הורה בוחר מי משחק במכשיר הזה
app.post('/api/me/child', requireParent, wrap(async (req, res) => {
  const childId = parseInt(req.body?.childId, 10);
  const { rows } = await query(`SELECT id FROM children WHERE id = $1 AND account_id = $2`, [childId, req.auth.account.id]);
  if (!rows[0]) return res.status(404).json({ error: 'ילד לא נמצא' });
  await query(`UPDATE sessions SET child_id = $1 WHERE id = $2`, [childId, req.auth.sessionId]);
  res.json({ ok: true });
}));

// ---------------------------------------------------------------------------
// ניהול משפחה (הורה בלבד): ילדים, מכשירים, מפתח Gemini
// ---------------------------------------------------------------------------
const AVATARS = ['🦁', '🐯', '🦊', '🐼', '🐨', '🐸', '🦄', '🐙', '🦋', '🐬', '🦖', '🚀'];

async function ownChild(req, id) {
  const { rows } = await query(`SELECT * FROM children WHERE id = $1 AND account_id = $2`, [parseInt(id, 10), req.auth.account.id]);
  if (!rows[0]) throw Object.assign(new Error('ילד לא נמצא'), { status: 404 });
  return rows[0];
}

app.post('/api/children', requireParent, wrap(async (req, res) => {
  const name = String(req.body?.name || '').trim().slice(0, 30);
  if (!name) return res.status(400).json({ error: 'צריך שם' });
  const gender = req.body?.gender === 'girl' ? 'girl' : 'boy';
  const avatar = AVATARS.includes(req.body?.avatar) ? req.body.avatar : AVATARS[Math.floor(Math.random() * AVATARS.length)];
  const { rows } = await query(
    `INSERT INTO children (account_id, name, gender, avatar) VALUES ($1, $2, $3, $4) RETURNING id, name, gender, avatar, stars`,
    [req.auth.account.id, name, gender, avatar],
  );
  // הילד הראשון נבחר אוטומטית במכשיר של ההורה
  if (!req.auth.child) await query(`UPDATE sessions SET child_id = $1 WHERE id = $2`, [rows[0].id, req.auth.sessionId]);
  res.json({ child: rows[0] });
}));

app.patch('/api/children/:id', requireParent, wrap(async (req, res) => {
  const c = await ownChild(req, req.params.id);
  const name = String(req.body?.name ?? c.name).trim().slice(0, 30) || c.name;
  const gender = req.body?.gender === 'girl' || req.body?.gender === 'boy' ? req.body.gender : c.gender;
  const avatar = AVATARS.includes(req.body?.avatar) ? req.body.avatar : c.avatar;
  await query(`UPDATE children SET name = $1, gender = $2, avatar = $3 WHERE id = $4`, [name, gender, avatar, c.id]);
  res.json({ ok: true });
}));

app.delete('/api/children/:id', requireParent, wrap(async (req, res) => {
  const c = await ownChild(req, req.params.id);
  await query(`DELETE FROM children WHERE id = $1`, [c.id]);
  res.json({ ok: true });
}));

app.post('/api/children/:id/pair', requireParent, wrap(async (req, res) => {
  const c = await ownChild(req, req.params.id);
  res.json({ code: await createPairCode(req.auth.account.id, c.id), minutes: 15 });
}));

app.get('/api/devices', requireParent, wrap(async (req, res) => {
  const { rows } = await query(
    `SELECT s.id, s.role, s.label, s.created_at, s.last_seen, s.member_email, c.name AS child_name
     FROM sessions s LEFT JOIN children c ON c.id = s.child_id
     WHERE s.account_id = $1 AND s.expires_at > now() ORDER BY s.last_seen DESC`,
    [req.auth.account.id],
  );
  res.json({ devices: rows.map((d) => ({ ...d, current: d.id === req.auth.sessionId })) });
}));

app.delete('/api/devices/:id', requireParent, wrap(async (req, res) => {
  await query(`DELETE FROM sessions WHERE id = $1 AND account_id = $2`, [parseInt(req.params.id, 10), req.auth.account.id]);
  res.json({ ok: true });
}));

// ---- הורים נוספים במשפחה ----
app.get('/api/family/parents', requireParent, wrap(async (req, res) => {
  const { rows } = await query(`SELECT email, created_at FROM account_members WHERE account_id = $1 ORDER BY created_at`, [req.auth.account.id]);
  res.json({ owner: req.auth.account.email, me: req.auth.email, members: rows });
}));

app.post('/api/family/parents', requireParent, wrap(async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) return res.status(400).json({ error: 'המייל לא נראה תקין' });
  const accId = req.auth.account.id;
  if (email === req.auth.account.email) return res.status(400).json({ error: 'זה המייל של בעל החשבון – הוא כבר הורה במשפחה' });
  const other = await memberAccountId(email);
  if (other === accId) return res.status(400).json({ error: 'המייל הזה כבר ברשימה' });
  if (other) return res.status(400).json({ error: 'המייל הזה כבר שייך למשפחה אחרת' });
  const own = await query(
    `SELECT a.id, (SELECT count(*)::int FROM children c WHERE c.account_id = a.id) AS kids FROM accounts a WHERE a.email = $1`, [email]);
  if (own.rows[0]?.kids > 0) return res.status(400).json({ error: 'למייל הזה כבר יש משפחה משלו עם ילדים, ולכן אי אפשר לצרף אותו' });
  const count = await query(`SELECT count(*)::int AS n FROM account_members WHERE account_id = $1`, [accId]);
  if (count.rows[0].n >= 5) return res.status(400).json({ error: 'אפשר עד 5 הורים נוספים' });
  await query(`INSERT INTO account_members (email, account_id, added_by) VALUES ($1, $2, $3)`, [email, accId, req.auth.email]);
  // אם המייל כבר נכנס בעבר למשפחה ריקה משלו – מנתקים את החיבורים הישנים כדי שייכנס מחדש למשפחה הזו
  if (own.rows[0]) await query(`DELETE FROM sessions WHERE account_id = $1 AND member_email IS NULL`, [own.rows[0].id]);
  res.json({ ok: true });
}));

app.delete('/api/family/parents/:email', requireParent, wrap(async (req, res) => {
  const email = String(req.params.email || '').toLowerCase();
  if (email === req.auth.email) return res.status(400).json({ error: 'אי אפשר להסיר את עצמך' });
  await query(`DELETE FROM account_members WHERE email = $1 AND account_id = $2`, [email, req.auth.account.id]);
  await query(`DELETE FROM sessions WHERE member_email = $1 AND account_id = $2`, [email, req.auth.account.id]);
  res.json({ ok: true });
}));

app.put('/api/settings/gemini', requireParent, wrap(async (req, res) => {
  const key = String(req.body?.key || '').trim();
  let model;
  try {
    model = await validateKey(key);
  } catch (err) {
    return res.status(400).json({ error: err.message || 'המפתח לא עבד' });
  }
  await query(`UPDATE accounts SET gemini_key_enc = $1, gemini_key_hint = $2 WHERE id = $3`,
    [encryptSecret(key), key.slice(-4), req.auth.account.id]);
  res.json({ ok: true, hint: key.slice(-4), model });
}));

app.delete('/api/settings/gemini', requireParent, wrap(async (req, res) => {
  await query(`UPDATE accounts SET gemini_key_enc = NULL, gemini_key_hint = NULL WHERE id = $1`, [req.auth.account.id]);
  res.json({ ok: true });
}));

// יומן פעולות ה-AI האחרונות של המשפחה (לאבחון)
app.get('/api/settings/gemini/log', requireParent, wrap(async (req, res) => {
  res.json(await aiLog(aiCtx(req)));
}));

// בדיקת חיבור אמיתית למודל (קריאה קטנה אחת) – מחזירה את השגיאה המדויקת אם יש
app.post('/api/settings/gemini/test', requireParent, wrap(async (req, res) => {
  const ctx = aiCtx(req);
  if (!ctx) return res.status(400).json({ error: 'אין מפתח Gemini שמור' });
  try {
    res.json(await testConnection(ctx));
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
}));

app.get('/api/settings', requireParent, wrap(async (req, res) => {
  res.json({ gemini: { hasKey: Boolean(req.auth.account.geminiKeyEnc), hint: req.auth.account.geminiKeyHint, model: ai.modelName(aiCtx(req)) } });
}));

// ---------------------------------------------------------------------------
// מצב הילד: כוכבים, הגדרות, "התיקון שלי"
// ---------------------------------------------------------------------------
async function getMistakes(childId) {
  const { rows } = await query(`SELECT * FROM mistakes WHERE child_id = $1 AND mastered = false ORDER BY updated_at DESC`, [childId]);
  return rows.map((r) => ({
    ...rowToItem(r), source: r.source, timesFailed: r.times_failed,
    correctDays: Array.isArray(r.correct_days) ? r.correct_days : [], hardOk: r.hard_ok,
  }));
}

// יום לפי שעון ישראל ("2026-12-04")
const israelDay = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date());

// מילה נחשבת "נלמדה" אחרי הצלחה ב-2 ימים שונים (לפחות פעם אחת במצב אלופים), או ב-3 ימים שונים
const isMastered = (days, hardOk) => (days >= 2 && hardOk) || days >= 3;

app.get('/api/state', requireChild, wrap(async (req, res) => {
  const c = req.auth.child;
  res.json({ stars: c.stars, difficulty: c.difficulty, seen: c.seen || {}, mistakes: await getMistakes(c.id) });
}));

app.post('/api/stars', requireChild, wrap(async (req, res) => {
  const delta = Math.max(-1000, Math.min(1000, parseInt(req.body?.delta, 10) || 0));
  const { rows } = await query(`UPDATE children SET stars = GREATEST(0, stars + $1) WHERE id = $2 RETURNING stars`, [delta, req.auth.child.id]);
  res.json({ stars: rows[0].stars });
}));

app.put('/api/progress', requireChild, wrap(async (req, res) => {
  const { difficulty, seen } = req.body || {};
  if (difficulty === 'easy' || difficulty === 'hard') await query(`UPDATE children SET difficulty = $1 WHERE id = $2`, [difficulty, req.auth.child.id]);
  if (seen && typeof seen === 'object') await query(`UPDATE children SET seen = $1 WHERE id = $2`, [JSON.stringify(seen), req.auth.child.id]);
  res.json({ ok: true });
}));

async function upsertMistake(childId, item, source, { countFailure = true } = {}) {
  const { rows } = await query(
    `INSERT INTO mistakes (child_id, word, category, missing_index, options, context, tip, source)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (child_id, word) DO UPDATE SET
       times_failed = mistakes.times_failed + $9,
       mastered = false,
       correct_days = CASE WHEN $9 > 0 THEN '[]'::jsonb ELSE mistakes.correct_days END,
       hard_ok = CASE WHEN $9 > 0 THEN false ELSE mistakes.hard_ok END,
       context = EXCLUDED.context,
       tip = EXCLUDED.tip,
       updated_at = now()
     RETURNING *, (xmax = 0) AS inserted`,
    [childId, item.word, item.category, item.missingIndex, JSON.stringify(item.options), item.context, item.tip, source, countFailure ? 1 : 0],
  );
  ttsWarm([item.word]); // קול של הילה למילה (אם עוד אין)
  return rows[0];
}

app.post('/api/mistakes', requireChild, wrap(async (req, res) => {
  const items = Array.isArray(req.body?.items) ? req.body.items : [];
  const source = String(req.body?.source || 'game').slice(0, 20);
  let added = 0;
  for (const raw of items.slice(0, 50)) {
    const item = normalizeItem(raw, raw.category in CATEGORIES ? raw.category : null);
    if (!item) continue;
    const row = await upsertMistake(req.auth.child.id, item, source);
    if (row?.inserted) added++;
  }
  res.json({ added, mistakes: await getMistakes(req.auth.child.id) });
}));

// הילד צדק במילה מ"התיקון שלי": סופרים את היום, ומוציאים אותה רק כשהיא באמת נלמדה
// (/master נשאר בשביל לשונית פתוחה עם גרסה ישנה של המשחק)
app.post(['/api/mistakes/correct', '/api/mistakes/master'], requireChild, wrap(async (req, res) => {
  const { rows: [m] } = await query(
    `SELECT id, correct_days, hard_ok FROM mistakes WHERE child_id = $1 AND word = $2 AND mastered = false`,
    [req.auth.child.id, String(req.body?.word || '')],
  );
  if (!m) return res.json({ found: false });
  const days = Array.isArray(m.correct_days) ? m.correct_days : [];
  const today = israelDay();
  if (!days.includes(today)) days.push(today);
  const hardOk = m.hard_ok || req.body?.mode === 'hard';
  const mastered = isMastered(days.length, hardOk);
  await query(
    `UPDATE mistakes SET correct_days = $1, hard_ok = $2, mastered = $3,
       updated_at = CASE WHEN $3 THEN now() ELSE updated_at END
     WHERE id = $4`,
    [JSON.stringify(days), hardOk, mastered, m.id],
  );
  res.json({ found: true, mastered, days: days.length, hardOk });
}));

app.delete('/api/mistakes/:word', requireChild, wrap(async (req, res) => {
  await query(`DELETE FROM mistakes WHERE child_id = $1 AND word = $2`, [req.auth.child.id, req.params.word]);
  res.json({ mistakes: await getMistakes(req.auth.child.id) });
}));

app.delete('/api/mistakes', requireChild, wrap(async (req, res) => {
  await query(`DELETE FROM mistakes WHERE child_id = $1 AND mastered = false`, [req.auth.child.id]);
  res.json({ mistakes: [] });
}));

app.post('/api/attempts', requireChild, wrap(async (req, res) => {
  const list = Array.isArray(req.body?.attempts) ? req.body.attempts : [req.body];
  for (const a of list.slice(0, 50)) {
    if (!a?.word || !CATEGORIES[a?.category]) continue;
    await query(`INSERT INTO attempts (child_id, word, category, correct, mode) VALUES ($1, $2, $3, $4, $5)`,
      [req.auth.child.id, String(a.word).slice(0, 40), a.category, Boolean(a.correct), a.mode === 'hard' ? 'hard' : 'easy']);
  }
  res.json({ ok: true });
}));

// ---------------------------------------------------------------------------
// מאגר מילים (משותף לכולם)
// ---------------------------------------------------------------------------
app.get('/api/words', requireLogin, wrap(async (_req, res) => {
  res.json({ bank: await getWordBank() });
}));

app.post('/api/words/generate', requireLogin, wrap(async (req, res) => {
  const category = req.body?.category;
  if (!CATEGORIES[category]) return res.status(400).json({ error: 'קטגוריה לא מוכרת' });
  const count = Math.max(5, Math.min(40, parseInt(req.body?.count, 10) || 20));
  res.json(await generateWordsForCategory(category, count, aiCtx(req)));
}));

// ---------------------------------------------------------------------------
// כלי אימות כתיב (מילון Hspell)
// ---------------------------------------------------------------------------
app.post('/api/spell', requireLogin, wrap(async (req, res) => {
  if (Array.isArray(req.body?.words)) {
    return res.json({
      words: req.body.words.slice(0, 200).map((w) => {
        const word = normalizeWord(w);
        const ok = isCorrect(word);
        return { word, correct: ok, suggestions: ok ? [] : suggest(word, 4) };
      }),
    });
  }
  res.json({ unknown: checkText(String(req.body?.text || '').slice(0, 5000)) });
}));

// הורה מאשר מילה שהמילון לא מכיר (שם פרטי, מילה חדשה) – משותף לכל המשתמשים המאושרים
app.post('/api/spell/allow', requireParent, wrap(async (req, res) => {
  const words = (req.body?.words || []).map(normalizeWord).filter(Boolean).slice(0, 50);
  for (const w of words) await query(`INSERT INTO allowed_words (word) VALUES ($1) ON CONFLICT DO NOTHING`, [w]);
  addExtraWords(words);
  res.json({ ok: true, words });
}));

// ---------------------------------------------------------------------------
// הוספת מילים מהמחברת (ידני / סריקה)
// ---------------------------------------------------------------------------
async function findBankItem(word) {
  const { rows } = await query(`SELECT * FROM words WHERE word = $1 ORDER BY (source = 'seed') DESC LIMIT 1`, [word]);
  return rows[0] ? rowToItem(rows[0]) : null;
}

// items: [{ word, context?, tip?, wrong? }]
app.post('/api/notebook/add', requireChild, wrap(async (req, res) => {
  const items = (Array.isArray(req.body?.items) ? req.body.items : []).slice(0, 40);
  const isParent = req.auth.role === 'parent';
  // רק הורה יכול לאשר כתיב שהמילון לא מכיר (שלא יישמר כתיב שגוי לתרגול)
  const force = Boolean(req.body?.force) && isParent;
  const source = ['manual', 'notebook_scan'].includes(req.body?.source) ? req.body.source : 'manual';

  const invalid = [];
  const valid = [];
  for (const it of items) {
    const word = normalizeWord(it.word);
    if (!word) continue;
    if (!isCorrect(word) && !force) invalid.push({ word, suggestions: suggest(word, 4) });
    else valid.push({ ...it, word });
  }
  if (invalid.length && !force) {
    return res.json({ needsConfirmation: true, invalid, validCount: valid.length, canKeep: isParent });
  }
  if (force) {
    const forced = valid.filter((v) => !isCorrect(v.word)).map((v) => v.word);
    for (const w of forced) await query(`INSERT INTO allowed_words (word) VALUES ($1) ON CONFLICT DO NOTHING`, [w]);
    addExtraWords(forced);
  }

  const ready = [];
  const toEnrich = [];
  for (const v of valid) {
    const bankItem = await findBankItem(v.word);
    if (bankItem && !v.context && !v.tip) ready.push(bankItem);
    else toEnrich.push(v);
  }
  let enriched = [];
  if (toEnrich.length) {
    const needAi = toEnrich.filter((v) => !(v.context && v.tip));
    const aiItems = needAi.length ? await ai.enrichWords(needAi.map((v) => v.word), aiCtx(req)).catch((e) => {
      console.warn('[notebook] enrich failed, using offline item:', e.message);
      return null;
    }) : [];
    const byWord = new Map((aiItems || []).map((i) => [i.word, i]));
    enriched = toEnrich.map((v) => {
      let base = byWord.get(v.word) || offlineItem(v.word, guessItemShape(v.word));
      // אם יש כתיב שגוי ידוע (מסריקה) – האות החסרה תהיה בדיוק האות שבה טעה הילד
      if (v.wrong) {
        const shape = itemFromCorrection(normalizeWord(v.wrong), v.word, v.word);
        base = { ...base, category: shape.category, missingIndex: shape.missingIndex, options: shape.options };
      }
      let context = String(v.context || base.context || '📓 מילה מהמחברת – איך כותבים נכון? ___').slice(0, 200);
      if (!context.includes('___')) context = context.includes(v.word) ? context.replace(v.word, '___') : `${context} (___)`;
      return {
        word: v.word,
        category: base.category,
        missingIndex: base.missingIndex,
        options: base.options,
        context,
        tip: String(v.tip || base.tip || `צלם בעיניים את המילה "${v.word}"!`).slice(0, 200),
      };
    });
  }
  let added = 0;
  for (const item of [...ready, ...enriched]) {
    const row = await upsertMistake(req.auth.child.id, item, source, { countFailure: false });
    if (row?.inserted) added++;
  }
  res.json({ added, total: ready.length + enriched.length, mistakes: await getMistakes(req.auth.child.id) });
}));

app.post('/api/scan-notebook', requireLogin, wrap(async (req, res) => {
  const dataUrl = String(req.body?.image || '');
  const m = dataUrl.match(/^data:(image\/(?:jpeg|png|webp|gif));base64,(.+)$/);
  if (!m) return res.status(400).json({ error: 'תמונה לא תקינה' });
  const ctx = aiCtx(req);
  if (!ai.aiAvailable(ctx)) {
    return res.status(503).json({ error: ctx ? 'ה-AI עמוס כרגע, נסו שוב בעוד כמה דקות' : 'סריקת מחברת דורשת מפתח Gemini (באזור ההורים)' });
  }
  res.json(await ai.scanNotebook({ mediaType: m[1], base64: m[2] }, ctx));
}));

// ---------------------------------------------------------------------------
// פסקאות: בלש, נושאי כתיבה, בדיקת פסקה
// ---------------------------------------------------------------------------
app.get('/api/detective-story', requireLogin, wrap(async (req, res) => {
  const story = await nextStory(aiCtx(req));
  if (!story) return res.status(404).json({ error: 'אין סיפורים' });
  res.json(story);
}));

app.get('/api/writer-prompt', requireLogin, wrap(async (req, res) => {
  res.json(await nextPrompt(aiCtx(req)));
}));

function sentenceContaining(text, word) {
  const sentences = text.split(/(?<=[.!?…])\s+|\n+/);
  return (sentences.find((s) => s.includes(word)) || text).trim();
}

const replaceWord = (str, from, to) =>
  str.replace(new RegExp(`(^|[^\\u05D0-\\u05EA])${from}(?=$|[^\\u05D0-\\u05EA])`, 'g'), `$1${to}`);

/** שומר שגיאה מהפסקה ב"התיקון שלי", עם המשפט שהילד עצמו כתב (אחרי תיקון שאר השגיאות) */
async function saveParagraphMistake(childId, text, m, allMistakes = []) {
  const baseWord = m.baseWord || stripPrefix(m.correct);
  const shape = itemFromCorrection(m.wrong, m.correct, baseWord);
  const prefix = m.correct.endsWith(baseWord) ? m.correct.slice(0, m.correct.length - baseWord.length) : '';
  let sentence = sentenceContaining(text, m.wrong);
  for (const other of allMistakes) if (other !== m) sentence = replaceWord(sentence, other.wrong, other.correct);
  sentence = sentence.length > 110 ? `${sentence.slice(0, 107)}...` : sentence;
  const context = sentence.includes(m.wrong)
    ? `✍️ מהפסקה שלך: ${replaceWord(sentence, m.wrong, `${prefix}___`)}`
    : '✍️ מהפסקה שלך – איך כותבים נכון? ___';
  return upsertMistake(childId, {
    word: shape.word,
    category: shape.category,
    missingIndex: shape.missingIndex,
    options: shape.options,
    context,
    tip: m.tip || `בפסקה כתבת "${m.wrong}" – הכתיב הנכון הוא "${m.correct}"!`,
  }, 'paragraph');
}

const PARAGRAPH_REWARD_WORDS = 20;
const PARAGRAPH_REWARD_STARS = 5;

app.post('/api/check-paragraph', requireChild, wrap(async (req, res) => {
  const text = String(req.body?.text || '').trim().slice(0, 3000);
  const prompt = String(req.body?.prompt || '').slice(0, 300);
  const targetWords = (req.body?.targetWords || []).slice(0, 5).map(String);
  if (text.length < 12) return res.status(400).json({ error: 'הפסקה קצרה מדי' });
  const child = req.auth.child;
  const ctx = aiCtx(req);

  // AI אם למשפחה יש מפתח; אם אין / נכשל / הגענו למגבלה – בדיקה בלי AI
  let result = null;
  let note = null;
  if (ai.aiAvailable(ctx)) {
    try {
      result = { ...(await ai.checkParagraph({ text, prompt, targetWords }, ctx)), suggestions: [] };
    } catch (err) {
      console.warn('[paragraph] AI check failed, using offline check:', err.message);
      note = err.rateLimited ? err.message : 'ה-AI לא זמין כרגע – בדקנו לפי המילון';
    }
  }
  if (!result) result = { ...offlineCheckParagraph(text, { bankTips: getBankTips(), gender: child.gender }), note };

  let newlySaved = 0;
  for (const m of result.mistakes) {
    const row = await saveParagraphMistake(child.id, text, m, result.mistakes);
    if (row?.inserted) newlySaved++;
  }

  const missingTargets = targetWords.filter((tw) => !text.includes(tw));

  // כוכבים על פסקה מושלמת – רק על פסקה באמת (מספיק מילים), ולא שוב על אותו טקסט / אותו נושא באותו יום
  let stars = 0;
  let rewardNote = null;
  if (result.isClean && missingTargets.length === 0) {
    const wordCount = text.split(/\s+/).filter(Boolean).length;
    if (wordCount < PARAGRAPH_REWARD_WORDS) {
      rewardNote = 'short';
    } else {
      const { rows: dup } = await query(
        `SELECT 1 FROM paragraphs WHERE child_id = $1 AND stars > 0
           AND (raw_text = $2 OR (prompt = $3 AND created_at > now() - interval '20 hours')) LIMIT 1`,
        [child.id, text, prompt],
      );
      if (dup.length) rewardNote = 'repeat';
      else stars = PARAGRAPH_REWARD_STARS;
    }
  }
  await recordActivity(child.id, 'writer');
  let totalStars = child.stars;
  if (stars) {
    const { rows } = await query(`UPDATE children SET stars = stars + $1 WHERE id = $2 RETURNING stars`, [stars, child.id]);
    totalStars = rows[0].stars;
  }
  await query(
    `INSERT INTO paragraphs (child_id, prompt, target_words, raw_text, corrected_text, mistakes, feedback, stars)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [child.id, prompt, JSON.stringify(targetWords), text, result.correctedText, JSON.stringify(result.mistakes), result.encouragement, stars],
  );
  res.json({
    ...result, missingTargets, starsAwarded: stars, rewardNote, rewardWords: PARAGRAPH_REWARD_WORDS, totalStars,
    newlySaved, mistakesList: await getMistakes(child.id),
  });
}));

// הילד אישר הצעה מסוג "כדאי לבדוק" (למשל מעוד -> מאוד) – שומרים אותה כשגיאה לתרגול
app.post('/api/paragraph/accept', requireChild, wrap(async (req, res) => {
  const text = String(req.body?.text || '').slice(0, 3000);
  const wrong = normalizeWord(req.body?.wrong);
  const correct = normalizeWord(req.body?.correct);
  if (!wrong || !correct || !isCorrect(correct)) return res.status(400).json({ error: 'תיקון לא תקין' });
  await saveParagraphMistake(req.auth.child.id, text, { wrong, correct, tip: String(req.body?.tip || '').slice(0, 200) });
  res.json({ mistakesList: await getMistakes(req.auth.child.id) });
}));

// ---------------------------------------------------------------------------
// אזור הורים
// ---------------------------------------------------------------------------
app.get('/api/parents/summary', requireParent, wrap(async (req, res) => {
  const accountId = req.auth.account.id;
  const children = (await query(`SELECT id, name, gender, avatar, stars FROM children WHERE account_id = $1 ORDER BY id`, [accountId])).rows;
  const requested = parseInt(req.query.child, 10);
  const child = children.find((c) => c.id === requested) || children.find((c) => c.id === req.auth.child?.id) || children[0] || null;

  let stats = null;
  if (child) {
    const cid = child.id;
    const perCat = await query(
      `SELECT category, count(*)::int AS total, sum(CASE WHEN correct THEN 1 ELSE 0 END)::int AS correct
       FROM attempts WHERE child_id = $1 GROUP BY category`, [cid]);
    const recent = await query(
      `SELECT category, count(*)::int AS total, sum(CASE WHEN correct THEN 1 ELSE 0 END)::int AS correct
       FROM attempts WHERE child_id = $1 AND created_at > now() - interval '7 days' GROUP BY category`, [cid]);
    const hardest = await query(
      `SELECT word, category, times_failed, mastered, source FROM mistakes WHERE child_id = $1
       ORDER BY mastered ASC, times_failed DESC, updated_at DESC LIMIT 20`, [cid]);
    const paragraphs = await query(`SELECT * FROM paragraphs WHERE child_id = $1 ORDER BY created_at DESC LIMIT 20`, [cid]);
    const mastered = await query(`SELECT count(*)::int AS n FROM mistakes WHERE child_id = $1 AND mastered = true`, [cid]);
    stats = {
      perCategory: perCat.rows, last7Days: recent.rows, hardest: hardest.rows,
      paragraphs: paragraphs.rows, masteredCount: mastered.rows[0].n,
    };
  }
  const bank = await query(`SELECT source, count(*)::int AS n FROM words GROUP BY source`);
  const pool = await query(`SELECT kind, source, count(*)::int AS n FROM content_pool GROUP BY kind, source`);
  const ctx = aiCtx(req);
  const aiLastError = await lastError(ctx);
  res.json({
    categories: Object.fromEntries(Object.entries(CATEGORIES).map(([k, v]) => [k, v.name])),
    children,
    child,
    stats,
    bank: bank.rows,
    pool: pool.rows,
    ai: { hasKey: Boolean(ctx), available: ai.aiAvailable(ctx), model: ctx ? ai.modelName(ctx) : null, lastError: aiLastError },
  });
}));

// עולם המשחק (מפה, חנות, אלבום, אתגרים, סיכום שבועי...) – src/game.js
registerGameRoutes(app, {
  wrap, aiCtx, requireChild, requireParent, upsertMistake, saveParagraphMistake, findBankItem, getMistakes,
});
// מסלול מתחילים (כיתה א') – src/beginners.js
registerBeginnerRoutes(app, { wrap, aiCtx, requireChild, requireParent, requireLogin });

// ---------------------------------------------------------------------------
app.use(express.static(path.join(here, 'public'), { extensions: ['html'] }));

const port = process.env.PORT || 3000;
(async () => {
  warmup();
  await initDb();
  await initSecrets();
  await seedIfNeeded();
  // קול של הילה לכל המילים במאגר ולמשפטי ההכתבה (ברקע; רק מה שעוד חסר)
  setTimeout(async () => {
    try {
      const { rows } = await query('SELECT DISTINCT word FROM words');
      ttsWarm([...rows.map((r) => r.word), ...STORY_SENTENCES]);
    } catch (err) { console.warn('[voice] warm-up of the word bank failed:', err.message); }
  }, 15000);
  // תיקון טקסט ישן – לעולם לא מונע מהאתר לעלות
  await repairForeignChars().catch((err) => console.error('[content] foreign-character repair failed:', err));
  app.listen(port, () => {
    console.log(`🏆 אלוף הכתיב running on http://localhost:${port}  (Google sign-in: ${GOOGLE_CLIENT_ID ? 'on' : 'off'}${DEV_LOGIN ? ', DEV_LOGIN on' : ''})`);
  });
})().catch((err) => {
  console.error('Startup failed:', err);
  process.exit(1);
});
