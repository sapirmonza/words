// =============================================================================
// חיבור ל-Gemini (לא חובה!). לכל משפחה יש מפתח משלה, שנשמר מוצפן בחשבון שלה.
// משפחה בלי מפתח עובדת במצב "בלי AI" (offline.js).
// כל פלט של המודל עובר אימות מול המילון בהמשך (ai.js).
//
// עמידות (בשכבה החינמית יש הרבה 503 ו-429):
//  - מחזיקים רשימה רחבה של מודלים: Flash ו-Flash-Lite, חדשים וותיקים, וכינויי latest
//  - כל בקשה מנסה את כל המודלים שלא בהפסקה, עד מגבלת זמן (לא עד מספר קבוע של מודלים)
//  - אורך ההפסקה למודל לפי סוג השגיאה: עומס (503) – דקה וחצי; 429 – לפי מה ש-Google
//    אומרת ("retry in 37s"), מכסה יומית שנגמרה – שעה, מודל בלי מכסה חינמית (limit: 0) – 12 שעות
//  - המודלים שעבדו (בבדיקת החיבור או בשימוש) מנוסים ראשונים, לפי הסדר – האחרון שעבד ראשון
//  - המצב (המודל שעבד, ההפסקות, יומן הפעולות) נשמר במסד הנתונים, כך שפריסה חדשה לא מוחקת אותו
//  - 400 על מבנה הבקשה -> מנסים דרך פשוטה יותר להחזיר JSON
// =============================================================================
import crypto from 'node:crypto';
import { z } from 'zod';
import { kvGet, kvSet } from './db.js';
import { cleanHebrewChars } from './spell.js';

/** מנקה תווים זרים מכל המחרוזות בתשובה של המודל (לפני האימות מול המילון) */
// keepNiqqud: בתוכן למתחילים הניקוד הוא העיקר – מנקים רק תווים זרים, לא את הניקוד
function deepClean(v, keepNiqqud = false) {
  if (typeof v === 'string') return keepNiqqud ? cleanForeignOnly(v) : cleanHebrewChars(v);
  if (Array.isArray(v)) return v.map((x) => deepClean(x, keepNiqqud));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deepClean(x, keepNiqqud)]));
  return v;
}
// אותיות מוכנות עם ניקוד -> אות + ניקוד, ומחיקת תווים בלתי נראים (בלי לגעת בניקוד עצמו)
function cleanForeignOnly(s) {
  return String(s ?? '').replace(/[\uFB1D-\uFB4F]/g, (c) => c.normalize('NFKD')).replace(/[\u00AD\u200B\u2060\uFEFF]/g, '');
}

export class AiError extends Error {
  constructor(message, { rateLimited = false, badKey = false, overloaded = false, status = null, coolMs = null } = {}) {
    super(message);
    this.rateLimited = rateLimited;
    this.badKey = badKey;
    this.overloaded = overloaded;
    this.status = status;
    this.coolMs = coolMs; // כמה זמן לא לנסות את המודל הזה שוב
  }
}

const BASE_URL = process.env.GEMINI_BASE_URL || ''; // רק לבדיקות מול שרת מדומה (scripts/mock-ai.js)
const FORCED_MODEL = process.env.GEMINI_MODEL || ''; // קביעת מודל ידנית (לא חובה)
const CALL_TIMEOUT_MS = 30_000; // לקריאה אחת למודל אחד
const REQUEST_BUDGET_MS = 70_000; // לכל הבקשה, על פני כל המודלים
const LOG_SIZE = 60;
const SEC = 1000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;
const keyId = (key) => crypto.createHash('sha256').update(key).digest('hex').slice(0, 16);

const clients = new Map(); // keyId -> GoogleGenAI
const keyCooldown = new Map(); // keyId -> until (ms) – כל המודלים נכשלו על מגבלה (לא נשמר במסד)
const states = new Map(); // keyId -> Promise<state>
let candidates = null; // רשימת המודלים לפי סדר עדיפות (משותפת – זה אותו קטלוג לכולם)

// ---------------------------------------------------------------------------
// מצב לכל מפתח: { good: [models], cool: {model: until}, log: [...], lastError }
// good = המודלים שעבדו, לפי סדר עדיפות. good[0] = המודל הראשון שננסה.
// ---------------------------------------------------------------------------
const loaded = new Map(); // keyId -> state (אחרי טעינה, לגישה סינכרונית)

function stateFor(key) {
  const id = keyId(key);
  if (!states.has(id)) {
    states.set(id, (async () => {
      let saved = null;
      try { saved = await kvGet(`ai_state:${id}`); } catch (err) { console.warn('[ai] could not load state:', err.message); }
      const st = {
        good: Array.isArray(saved?.good) ? saved.good : (saved?.lastGood ? [saved.lastGood] : []),
        cool: saved?.cool || {},
        log: Array.isArray(saved?.log) ? saved.log : [],
        lastError: saved?.lastError || null,
      };
      loaded.set(id, st);
      return st;
    })());
  }
  return states.get(id);
}

const saveTimer = new Map();
function save(key, st) {
  const id = keyId(key);
  clearTimeout(saveTimer.get(id));
  saveTimer.set(id, setTimeout(() => {
    const now = Date.now();
    for (const [m, until] of Object.entries(st.cool)) if (until <= now) delete st.cool[m];
    kvSet(`ai_state:${id}`, { good: st.good, cool: st.cool, log: st.log, lastError: st.lastError })
      .catch((err) => console.warn('[ai] could not save state:', err.message));
  }, 500));
}

function logEvent(st, entry) {
  st.log.unshift({ at: new Date().toISOString(), ...entry });
  if (st.log.length > LOG_SIZE) st.log.length = LOG_SIZE;
}

/** ctx = { key } – המפתח של המשפחה (מפוענח). בלי מפתח / בהפסקה כללית -> false */
export function aiAvailable(ctx) {
  if (!ctx?.key) return false;
  return Date.now() >= (keyCooldown.get(keyId(ctx.key)) || 0);
}

async function getClient(key) {
  const id = keyId(key);
  if (!clients.has(id)) {
    const { GoogleGenAI } = await import('@google/genai');
    // v1beta: שם נתמכים systemInstruction ו-responseJsonSchema (ב-v1 חלק מהם חסרים)
    clients.set(id, new GoogleGenAI({
      apiKey: key,
      apiVersion: process.env.GEMINI_API_VERSION || 'v1beta',
      ...(BASE_URL ? { httpOptions: { baseUrl: BASE_URL } } : {}),
    }));
  }
  return clients.get(id);
}

/**
 * מודלים יציבים מסדרות Flash ו-Flash-Lite (בלי preview/exp), בסדר מעורב:
 * Flash חדש, Lite חדש, Flash קודם, Lite קודם... ובסוף הכינויים "latest".
 * כך אם הסדרה החדשה עמוסה, יש מהר חלופה מסדרה אחרת.
 */
async function listModels(client) {
  const flash = [];
  const lite = [];
  const aliases = [];
  const pager = await client.models.list();
  for await (const m of pager) {
    const name = String(m.name || '').replace('models/', '');
    const actions = m.supportedActions || [];
    if (actions.length && !actions.includes('generateContent')) continue;
    const match = /^gemini-(\d+(?:\.\d+)?)-flash(-lite)?$/.exec(name);
    if (match) (match[2] ? lite : flash).push({ name, version: parseFloat(match[1]) });
    else if (/^gemini-flash(-lite)?-latest$/.test(name)) aliases.push(name);
  }
  const byVersion = (a, b) => b.version - a.version;
  flash.sort(byVersion);
  lite.sort(byVersion);
  const mixed = [];
  for (let i = 0; i < Math.max(flash.length, lite.length); i++) {
    if (flash[i]) mixed.push(flash[i].name);
    if (lite[i]) mixed.push(lite[i].name);
  }
  return [...mixed.slice(0, 8), ...aliases];
}

async function getCandidates(client) {
  if (FORCED_MODEL) return [FORCED_MODEL];
  if (!candidates?.length) {
    const list = await listModels(client);
    candidates = list.length ? list : ['gemini-flash-latest', 'gemini-flash-lite-latest'];
    console.log(`[ai] Gemini models (in order of preference): ${candidates.join(', ')}`);
  }
  return candidates;
}

function mapError(err) {
  const status = err?.status;
  const msg = String(err?.message || '');
  if (status === 429) {
    // ההודעה של Google ארוכה; מוציאים ממנה את מה שחשוב לפני שמקצרים
    const retry = /retry in ([\d.]+)\s*s/i.exec(msg) || /"retryDelay"\s*:\s*"(\d+)s"/.exec(msg);
    if (/limit:\s*0\b/.test(msg)) {
      return new AiError('429 – למודל הזה אין מכסה בשכבה החינמית', { rateLimited: true, status, coolMs: 12 * HOUR });
    }
    if (/per\s*day|PerDay/i.test(msg)) {
      return new AiError('429 – נגמרה המכסה היומית של המודל הזה', { rateLimited: true, status, coolMs: HOUR });
    }
    if (retry) {
      const secs = Math.ceil(parseFloat(retry[1]));
      return new AiError(`429 – יותר מדי בקשות בדקה, אפשר לנסות שוב בעוד ${secs} שניות`, {
        rateLimited: true, status, coolMs: Math.min(Math.max((secs + 2) * SEC, 10 * SEC), 10 * MIN),
      });
    }
    return new AiError(`429 – מגבלת שימוש: ${msg.slice(0, 160)}`, { rateLimited: true, status, coolMs: 5 * MIN });
  }
  if (status === 400 && /api key/i.test(msg)) return new AiError('מפתח Gemini לא תקין', { badKey: true, status });
  if (status === 401 || status === 403) return new AiError('מפתח Gemini לא מורשה', { badKey: true, status });
  if ([500, 503, 504].includes(status)) return new AiError(`עמוס כרגע (${status})`, { overloaded: true, status, coolMs: 90 * SEC });
  if (status === 'timeout') return new AiError('לא ענה בזמן (timeout)', { overloaded: true, status, coolMs: 3 * MIN });
  if (status === 404) return new AiError('המודל לא קיים (404)', { status, coolMs: 24 * HOUR });
  return new AiError(`Gemini error ${status || ''}: ${msg.slice(0, 300)}`, { status });
}

/** בדיקת מפתח לפני שמירה: מחזיר את שם המודל הראשון ברשימה, או זורק AiError */
export async function validateKey(key) {
  // פורמט ישן: AIza...   |   פורמט חדש: AQ.xxxx (עם נקודה)
  if (!/^[A-Za-z0-9_.\-]{20,300}$/.test(key)) throw new AiError('המפתח לא נראה כמו מפתח Gemini', { badKey: true });
  const client = await getClient(key);
  try {
    return (await getCandidates(client))[0];
  } catch (err) {
    clients.delete(keyId(key));
    throw mapError(err);
  }
}

function toJsonSchema(schema) {
  const json = z.toJSONSchema(schema);
  delete json.$schema;
  return json;
}

function withTimeout(promise, ms) {
  let t;
  const timeout = new Promise((_, reject) => {
    t = setTimeout(() => reject(Object.assign(new Error('timeout'), { status: 'timeout' })), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(t));
}

/** קריאה למודל אחד, עם 3 דרכים לקבל JSON (מהמדויקת לגמישה) */
async function callModel(client, model, { system, parts, schema, timeoutMs = CALL_TIMEOUT_MS, keepNiqqud = false }) {
  const jsonSchema = toJsonSchema(schema);
  const schemaText = `\n\nReturn ONLY a JSON object (no markdown) that matches this JSON Schema:\n${JSON.stringify(jsonSchema)}`;
  const strategies = [
    () => ({ contents: [{ role: 'user', parts }], config: { systemInstruction: system, responseMimeType: 'application/json', responseJsonSchema: jsonSchema } }),
    () => ({ contents: [{ role: 'user', parts }], config: { systemInstruction: system + schemaText, responseMimeType: 'application/json' } }),
    () => ({ contents: [{ role: 'user', parts: [{ text: system + schemaText }, ...parts] }], config: { responseMimeType: 'application/json' } }),
  ];
  let lastErr = null;
  for (const [i, build] of strategies.entries()) {
    let res;
    try {
      res = await withTimeout(client.models.generateContent({ model, ...build() }), timeoutMs);
    } catch (err) {
      const mapped = mapError(err);
      // רק 400 על מבנה הבקשה שווה ניסיון בדרך אחרת; השאר עולות למעלה
      if (mapped.rateLimited || mapped.badKey || mapped.overloaded || err?.status !== 400) throw mapped;
      console.warn(`[ai] ${model} strategy ${i + 1} failed (${err.status}): ${String(err.message).slice(0, 300)}`);
      lastErr = mapped;
      continue;
    }
    const text = String(res.text || '').trim().replace(/^```(?:json)?\s*|\s*```$/g, '');
    if (!text) {
      lastErr = new AiError(`תשובה ריקה (finishReason: ${res.candidates?.[0]?.finishReason || 'unknown'})`);
      continue;
    }
    try {
      return schema.parse(deepClean(JSON.parse(text), keepNiqqud));
    } catch (err) {
      console.warn(`[ai] ${model} strategy ${i + 1}: unexpected JSON: ${String(err.message).slice(0, 300)}`);
      lastErr = new AiError(`JSON לא צפוי: ${String(err.message).slice(0, 200)}`);
    }
  }
  throw lastErr || new AiError('Gemini call failed');
}

/** מודל שעבד עובר לראש רשימת המודלים הטובים */
function markGood(st, model) {
  st.good = [model, ...st.good.filter((m) => m !== model)];
}

/** סדר הניסיון לבקשה הזו: קודם המודלים שעבדו (לפי הסדר), אחר כך כל השאר. מדלגים על מודלים בהפסקה */
function orderFor(st, models) {
  const now = Date.now();
  const good = st.good.filter((m) => models.includes(m));
  const ordered = [...good, ...models.filter((m) => !good.includes(m))];
  const usable = ordered.filter((m) => (st.cool[m] || 0) <= now);
  if (usable.length) return usable;
  // כולם בהפסקה – מנסים בכל זאת את אלה שההפסקה שלהם נגמרת הכי מהר (כנראה עומס זמני)
  return [...ordered].sort((a, b) => (st.cool[a] || 0) - (st.cool[b] || 0)).slice(0, 3);
}

function coolModel(st, model, err) {
  const ms = err.coolMs || 5 * MIN;
  st.cool[model] = Date.now() + ms;
  console.warn(`[ai] ${model}: ${err.message} – skipping it for ${Math.round(ms / SEC)}s`);
}

/** content: string | Array<{type:'text', text} | {type:'image'|'audio', mediaType, base64}> */
export async function callStructured({ system, content, schema, task = 'ai', keepNiqqud = false }, ctx) {
  if (!ctx?.key) throw new AiError('AI is not configured for this family');
  if (!aiAvailable(ctx)) throw new AiError('ה-AI בהפסקה קצרה – ממשיכים בינתיים בלי AI', { rateLimited: true });
  const st = await stateFor(ctx.key);
  const client = await getClient(ctx.key);
  let models;
  try {
    models = await getCandidates(client);
  } catch (err) {
    return fail(ctx, st, task, mapError(err));
  }
  const parts = (typeof content === 'string' ? [{ type: 'text', text: content }] : content)
    .map((c) => (c.type === 'image' || c.type === 'audio' ? { inlineData: { mimeType: c.mediaType, data: c.base64 } } : { text: c.text }));

  const start = Date.now();
  const tried = [];
  let allRateLimited = true;
  for (const model of orderFor(st, models)) {
    const left = REQUEST_BUDGET_MS - (Date.now() - start);
    if (left < 5 * SEC) {
      tried.push('(נגמר הזמן לבקשה הזו)');
      allRateLimited = false;
      break;
    }
    const t0 = Date.now();
    try {
      const out = await callModel(client, model, { system, parts, schema, keepNiqqud, timeoutMs: Math.min(CALL_TIMEOUT_MS, left) });
      if (st.good[0] !== model) console.log(`[ai] using model ${model}`);
      markGood(st, model);
      delete st.cool[model];
      st.lastError = null;
      keyCooldown.delete(keyId(ctx.key));
      logEvent(st, { task, model, ok: true, ms: Date.now() - t0 });
      save(ctx.key, st);
      return out;
    } catch (err) {
      logEvent(st, { task, model, ok: false, ms: Date.now() - t0, error: err.message });
      if (err.badKey) return fail(ctx, st, task, err);
      tried.push(`${model}: ${err.message}`);
      if (!err.rateLimited) allRateLimited = false;
      if (err.coolMs) coolModel(st, model, err);
      else return fail(ctx, st, task, err); // שגיאה אחרת (למשל JSON) – לא נוגעים בשאר המודלים
    }
  }
  // כל המודלים נכשלו. אם כולם על מגבלה – הפסקה של דקה לכל המפתח
  if (allRateLimited) keyCooldown.set(keyId(ctx.key), Date.now() + MIN);
  return fail(ctx, st, task, new AiError(
    `כל מודלי Gemini לא זמינים כרגע – ממשיכים בינתיים בלי AI. (${tried.join(' | ')})`,
    { overloaded: !allRateLimited, rateLimited: allRateLimited },
  ));
}

// ---- קול של Gemini (TTS): מחזיר PCM של 24kHz, או זורק שגיאה ----
const TTS_MODELS = ['gemini-2.5-flash-preview-tts', 'gemini-2.5-flash-tts'];
export async function generateSpeech(text, ctx, { voice = 'Sulafat' } = {}) {
  if (!ctx?.key) throw new AiError('AI is not configured for this family');
  const client = await getClient(ctx.key);
  let lastErr = null;
  for (const model of TTS_MODELS) {
    try {
      const res = await withTimeout(client.models.generateContent({
        model,
        contents: [{ role: 'user', parts: [{ text: `Read aloud in Hebrew, slowly, softly and warmly, like a kind first-grade teacher, exactly as written with its niqqud: ${text}` }] }],
        config: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } } },
      }), 25000);
      const part = res?.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
      if (part) return { data: part.inlineData.data, mime: part.inlineData.mimeType || 'audio/L16;rate=24000', model };
      lastErr = new AiError('no audio in TTS response');
    } catch (err) {
      lastErr = mapError(err);
      if (lastErr.badKey) break;
    }
  }
  throw lastErr || new AiError('TTS failed');
}

// השגיאה האחרונה של כל מפתח – מוצגת באזור ההורים כדי שאפשר יהיה להבין מה קרה
function fail(ctx, st, task, err) {
  st.lastError = { message: err.message, at: new Date().toISOString() };
  logEvent(st, { task, model: '—', ok: false, ms: 0, error: `עבר למצב בלי AI: ${err.message.slice(0, 120)}` });
  save(ctx.key, st);
  console.warn(`[ai] ${task} failed: ${err.message}`);
  throw err;
}

export async function lastError(ctx) {
  return ctx?.key ? (await stateFor(ctx.key)).lastError || null : null;
}

/** יומן הפעולות האחרונות + המודלים שבהפסקה כרגע – לאזור ההורים */
export async function aiLog(ctx) {
  if (!ctx?.key) return { log: [], cooling: [], good: [], models: candidates || [] };
  const st = await stateFor(ctx.key);
  const now = Date.now();
  const cooling = Object.entries(st.cool)
    .filter(([, until]) => until > now)
    .map(([model, until]) => ({ model, until: new Date(until).toISOString() }));
  return { log: st.log, cooling, good: st.good, models: candidates || [] };
}

/**
 * בדיקת חיבור מאזור ההורים: שאלה קטנה לכל אחד מהמודלים ברשימה, ודוח מלא.
 * מעדכן גם את ההפסקות: מודל שעבד חוזר לרשימה, מודל שנכשל נכנס להפסקה.
 */
export async function testConnection(ctx) {
  const st = await stateFor(ctx.key);
  const client = await getClient(ctx.key);
  const models = await getCandidates(client).catch((err) => { throw mapError(err); });
  const schema = z.object({ ok: z.boolean(), word: z.string() });
  const parts = [{ text: 'Return ok=true and the Hebrew word for "hello" in the field word.' }];
  const results = [];
  for (const model of models) {
    const t0 = Date.now();
    try {
      const out = await callModel(client, model, { system: 'You are a connection test. Answer in Hebrew.', parts, schema });
      results.push({ model, ok: true, ms: Date.now() - t0, word: out.word });
      delete st.cool[model];
      logEvent(st, { task: 'בדיקה', model, ok: true, ms: Date.now() - t0 });
    } catch (err) {
      results.push({ model, ok: false, ms: Date.now() - t0, error: err.message });
      logEvent(st, { task: 'בדיקה', model, ok: false, ms: Date.now() - t0, error: err.message });
      if (err.badKey) break;
      if (err.coolMs) coolModel(st, model, err);
    }
  }
  const working = results.find((r) => r.ok) || null;
  if (working) {
    st.good = results.filter((r) => r.ok).map((r) => r.model);
    console.log(`[ai] connection test: working models: ${st.good.join(', ')}`);
    keyCooldown.delete(keyId(ctx.key));
    st.lastError = null;
  }
  save(ctx.key, st);
  return { working: working?.model || null, good: st.good, results };
}

export function modelName(ctx) {
  const key = ctx?.key;
  const good = key ? loaded.get(keyId(key))?.good?.[0] : null;
  return good || candidates?.[0] || FORCED_MODEL || '(auto)';
}
